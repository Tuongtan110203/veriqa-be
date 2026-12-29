import { Inject, Injectable, Logger } from '@nestjs/common';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import { IntegrationErrors } from '../../integrations/integrations.errors';
import {
  escapeSlack,
  SlackService,
} from '../../integrations/services/slack.service';
import { MailTemplates } from '../../mail/mail-templates';
import { Mailer } from '../../mail/mailer';
import { ProjectErrors } from '../../projects/projects.errors';
import { ProjectsService } from '../../projects/services/projects.service';
import type { Membership } from '../../workspaces/roles';
import type { SaveTestReportDto } from '../dto/test-schedules.dto';
import {
  type ReportRow,
  type TestChange,
  TestReportRepository,
} from '../repositories/test-report.repository';
import { TestSchedulesRepository } from '../repositories/test-schedules.repository';
import { reportText, slackText } from '../report-text';
import { TestScheduleErrors } from '../test-schedules.errors';
import { nextAt } from '../when';

const DAY_MS = 86_400_000;
/** After a long silence (a holiday, nobody ran a test) the report still covers this much at most. */
const MAX_PERIOD_MS = 7 * DAY_MS;
const SHOWN = 10;

export type ReportTest = Omit<TestChange, 'failsNow' | 'failedBefore'>;
type Tests = { count: number; items: ReportTest[] };
export type Report = {
  project: { id: string; key: string; name: string };
  from: string;
  to: string;
  timezone: string;
  branch: string | null;
  totals: {
    tests: number;
    passed: number;
    failed: number;
    flaky: number;
    /** passed ÷ executed, as everywhere in Veriqa; null = nothing ran */
    passRate: number | null;
  };
  runs: {
    count: number;
    items: Awaited<ReturnType<TestReportRepository['runs']>>;
  };
  /** failed now, and did not fail the last time before the period */
  newFailures: Tests;
  stillFailing: Tests;
  fixed: Tests;
  /** scheduled runs that did not do what they should */
  problems: {
    name: string;
    kind: 'not_started' | 'no_results' | 'waiting' | 'running';
    at: string;
    reason: string | null;
  }[];
};

/** The morning report: what the automated tests found since the last one, by email and in Slack. */
/** A test fails, or a scheduled run did not work. A run that is still going is neither. */
const hasBadNews = (report: Report) =>
  report.totals.failed > 0 ||
  report.problems.some(
    (p) => p.kind === 'not_started' || p.kind === 'no_results',
  );

@Injectable()
export class TestReportService {
  private readonly log = new Logger(TestReportService.name);
  private readonly appUrl: string;

  constructor(
    private readonly repo: TestReportRepository,
    private readonly schedules: TestSchedulesRepository,
    private readonly projects: ProjectsService,
    private readonly slack: SlackService,
    private readonly mailer: Mailer,
    @Inject(authConfig.KEY) cfg: AuthConfig,
  ) {
    this.appUrl = cfg.appUrl.replace(/\/$/, '');
  }

  // ── settings ──
  async get(m: Membership, projectId: string) {
    const row = await this.repo.find(projectId);
    const slack = await this.slack.get(m.workspaceId);
    return {
      /** null = never set up */
      report: row
        ? {
            enabled: row.enabled,
            atTime: row.atTime,
            timezone: row.timezone,
            days: row.days,
            branch: row.branch,
            recipients: row.recipients,
            slack: row.slack,
            onlyFailures: row.onlyFailures,
            nextSendAt: row.nextSendAt,
            lastSentAt: row.lastSentAt,
          }
        : null,
      slackConnected: slack.connected,
      /** false = no mail server is set up, so nothing would arrive */
      emailDelivers: this.mailer.delivers,
    };
  }

  async save(m: Membership, projectId: string, dto: SaveTestReportDto) {
    if (dto.enabled && !dto.recipients.length && !dto.slack)
      throw TestScheduleErrors.nobodyToTell();
    const before = await this.repo.find(projectId);
    // someone who left since is dropped quietly; anyone added now must be able to open the project
    const people = new Set(
      (await this.repo.people(projectId, dto.recipients)).map((p) => p.userId),
    );
    const known = new Set(before?.recipients);
    if (dto.recipients.some((id) => !people.has(id) && !known.has(id)))
      throw TestScheduleErrors.recipientNotMember();
    if (dto.slack && !(await this.slack.get(m.workspaceId)).connected)
      throw IntegrationErrors.slackNotConnected();
    const days = [...dto.days].sort();
    await this.repo.save({
      projectId,
      enabled: dto.enabled,
      atTime: dto.atTime,
      timezone: dto.timezone,
      days,
      branch: dto.branch ?? null,
      recipients: dto.recipients.filter((id) => people.has(id)),
      slack: dto.slack,
      onlyFailures: dto.onlyFailures ?? false,
      nextSendAt: nextAt({ ...dto, days }).toISOString(),
      updatedBy: m.userId,
    });
    return this.get(m, projectId);
  }

  // ── content ──
  /** What a report sent now would say. */
  async preview(projectId: string) {
    return this.compose(projectId, await this.repo.find(projectId));
  }

  private async compose(
    projectId: string,
    settings:
      | Pick<ReportRow, 'branch' | 'timezone' | 'lastSentAt' | 'skippedAt'>
      | undefined,
  ): Promise<Report> {
    const project = await this.projects.findById(projectId);
    if (!project) throw ProjectErrors.notFound();
    const now = Date.now();
    // a report left out because nothing failed ends its period too
    const ended = [settings?.lastSentAt, settings?.skippedAt].flatMap((at) =>
      at ? [Date.parse(at)] : [],
    );
    const last = ended.length ? Math.max(...ended) : now - DAY_MS;
    const window = {
      from: new Date(Math.max(last, now - MAX_PERIOD_MS)).toISOString(),
      to: new Date(now).toISOString(),
      branch: settings?.branch ?? null,
    };
    const [runs, totals, changes, unanswered, schedules] = await Promise.all([
      this.repo.runs(projectId, window),
      this.repo.totals(projectId, window),
      this.repo.changes(projectId, window),
      this.repo.unanswered(projectId, window),
      this.schedules.list(projectId),
    ]);
    const tests = (want: (t: TestChange) => boolean): Tests => {
      const all = changes.filter(want);
      return {
        count: all.length,
        items: all.slice(0, SHOWN).map((t) => ({
          code: t.code,
          title: t.title,
          suiteName: t.suiteName,
          filePath: t.filePath,
          browsers: t.browsers,
          error: t.error,
          runId: t.runId,
        })),
      };
    };
    const executed = totals.passed + totals.failed + totals.flaky;
    const KIND = {
      queued: 'waiting',
      running: 'running',
      cancelled: 'no_results',
    } as const;
    return {
      project: { id: project.id, key: project.key, name: project.name },
      from: window.from,
      to: window.to,
      timezone: settings?.timezone ?? 'UTC',
      branch: window.branch,
      totals: {
        ...totals,
        passRate: executed
          ? // never "100%" while something fails
            Math.floor((totals.passed / executed) * 100)
          : null,
      },
      runs: { count: runs.length, items: runs.slice(0, SHOWN) },
      newFailures: tests((t) => t.failsNow && !t.failedBefore),
      stillFailing: tests((t) => t.failsNow && t.failedBefore),
      fixed: tests((t) => !t.failsNow),
      problems: [
        ...schedules
          .filter(
            (s) =>
              s.lastError &&
              s.lastRunAt &&
              Date.parse(s.lastRunAt) > Date.parse(window.from),
          )
          .map((s) => ({
            name: s.name,
            kind: 'not_started' as const,
            at: new Date(s.lastRunAt!).toISOString(),
            reason: s.lastError,
          })),
        ...unanswered.map((r) => ({
          name: r.name,
          kind: KIND[r.status as keyof typeof KIND],
          at: new Date(r.startedAt).toISOString(),
          reason: null,
        })),
      ],
    };
  }

  // ── sending ──
  /** To the caller only, to see what it looks like. */
  async sendTest(m: Membership, projectId: string) {
    const [me] = await this.repo.people(projectId, [m.userId]);
    if (!me) throw ProjectErrors.notFound();
    const report = await this.preview(projectId);
    await this.mail(report, me);
    return { sentTo: me.email };
  }

  /** On time. Nothing ran and nothing went wrong → no message; the next report covers that time too. */
  async sendDue(row: ReportRow) {
    const report = await this.compose(row.projectId, row);
    if (!report.runs.count && !report.problems.length) return false;
    if (row.onlyFailures && !hasBadNews(report)) {
      await this.repo.markSkipped(row.projectId, report.to);
      return false;
    }
    // saved first: a slow mail server must not make the next report repeat this one
    await this.repo.markSent(row.projectId, report.to);
    for (const person of await this.repo.people(row.projectId, row.recipients))
      await this.mail(report, person).catch((e: unknown) =>
        this.log.warn(`Report of ${row.projectId} not emailed — ${String(e)}`),
      );
    if (row.slack) {
      const [owner] = row.updatedBy
        ? await this.repo.people(row.projectId, [row.updatedBy])
        : [];
      await this.slack.post(
        row.projectId,
        slackText(
          reportText(report, owner?.locale ?? 'en', this.appUrl),
          this.link(row.projectId),
          escapeSlack,
        ),
      );
    }
    return true;
  }

  private link(projectId: string) {
    return `${this.appUrl}/executions?project=${projectId}`;
  }

  private mail(report: Report, to: { email: string; locale: string }) {
    return this.mailer.send(
      MailTemplates.testReport({
        to: to.email,
        lang: to.locale,
        text: reportText(report, to.locale, this.appUrl),
        url: this.link(report.project.id),
        appUrl: this.appUrl,
      }),
    );
  }
}
