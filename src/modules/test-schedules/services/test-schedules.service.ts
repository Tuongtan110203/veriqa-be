import { Inject, Injectable, Logger } from '@nestjs/common';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import { ONE_TAG } from '../../executions/ci-selection';
import { ExecutionErrors } from '../../executions/executions.errors';
import { CiConnectionsService } from '../../executions/services/ci-connections.service';
import { CiSelectionService } from '../../executions/services/ci-selection.service';
import { RunsService } from '../../executions/services/runs.service';
import { SlackService } from '../../integrations/services/slack.service';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { ProjectErrors } from '../../projects/projects.errors';
import { ProjectsService } from '../../projects/services/projects.service';
import type { Membership } from '../../workspaces/roles';
import type {
  CreateTestScheduleDto,
  UpdateTestScheduleDto,
} from '../dto/test-schedules.dto';
import { TestSchedulesRepository } from '../repositories/test-schedules.repository';
import { notStartedText, scheduledTests, startedText } from '../schedule-text';
import { TestScheduleErrors } from '../test-schedules.errors';
import { nextAt } from '../when';

const MAX_SCHEDULES = 10;

type Startable = {
  id: string;
  projectId: string;
  name: string;
  branch: string | null;
  grep: string | null;
  suiteIds: string[];
};
/** `tests`: how many, when suites were chosen */
type Started = { runId: string; tests?: number };

/** "@smoke" is a tag, as in Run on GitHub CI; anything else is a pattern of their own. */
const tagOf = (grep: string | null) =>
  grep?.startsWith('@') && ONE_TAG.test(grep) ? grep.slice(1) : undefined;

/** "Run the tests every night at 1": the project's GitHub workflow is started at the times people chose. */
@Injectable()
export class TestSchedulesService {
  private readonly log = new Logger(TestSchedulesService.name);
  private readonly appUrl: string;

  constructor(
    private readonly repo: TestSchedulesRepository,
    private readonly ci: CiConnectionsService,
    private readonly selection: CiSelectionService,
    private readonly projects: ProjectsService,
    private readonly notifications: NotificationsService,
    private readonly runs: RunsService,
    private readonly slack: SlackService,
    @Inject(authConfig.KEY) cfg: AuthConfig,
  ) {
    this.appUrl = cfg.appUrl.replace(/\/$/, '');
  }

  async list(projectId: string) {
    const rows = await this.repo.list(projectId);
    return rows.map((r) => ({
      ...r,
      lastRun: r.lastRun?.id ? r.lastRun : null,
    }));
  }

  async get(projectId: string, id: string) {
    const row = await this.repo.find(projectId, id);
    if (!row) throw TestScheduleErrors.notFound();
    return { ...row, lastRun: row.lastRun?.id ? row.lastRun : null };
  }

  async create(m: Membership, projectId: string, dto: CreateTestScheduleDto) {
    if (!(await this.ci.repoAccess(projectId)))
      throw ExecutionErrors.ciNotConnected();
    if ((await this.repo.count(projectId)) >= MAX_SCHEDULES)
      throw TestScheduleErrors.tooMany(MAX_SCHEDULES);
    const what = { grep: dto.grep ?? null, suiteIds: dto.suiteIds ?? [] };
    await this.check(projectId, what, what.suiteIds);
    const id = await this.repo.insert({
      projectId,
      name: dto.name,
      enabled: dto.enabled ?? true,
      atTime: dto.atTime,
      timezone: dto.timezone,
      days: [...dto.days].sort(),
      branch: dto.branch ?? null,
      ...what,
      nextRunAt: nextAt(dto).toISOString(),
      createdBy: m.userId,
      updatedBy: m.userId,
    });
    return this.get(projectId, id);
  }

  async update(
    m: Membership,
    projectId: string,
    id: string,
    dto: UpdateTestScheduleDto,
  ) {
    const before = await this.get(projectId, id);
    const when = {
      atTime: dto.atTime ?? before.atTime,
      timezone: dto.timezone ?? before.timezone,
      days: dto.days ? [...dto.days].sort() : before.days,
    };
    const what = {
      grep: dto.grep === undefined ? before.grep : dto.grep,
      suiteIds: dto.suiteIds ?? before.suiteIds,
    };
    // a suite deleted since stays in the way of nothing but a new choice
    await this.check(projectId, what, dto.suiteIds ?? []);
    await this.repo.update(projectId, id, {
      ...dto,
      ...when,
      ...what,
      // also when it is switched on again: the time it slept through is not made up for
      nextRunAt: nextAt(when).toISOString(),
      updatedBy: m.userId,
      updatedAt: new Date().toISOString(),
    });
    return this.get(projectId, id);
  }

  private async check(
    projectId: string,
    what: { grep: string | null; suiteIds: string[] },
    chosen: string[],
  ) {
    if (what.grep && what.suiteIds.length)
      throw TestScheduleErrors.oneSelection();
    if (
      chosen.length &&
      (await this.repo.countSuites(projectId, chosen)) < chosen.length
    )
      throw TestScheduleErrors.suiteNotFound();
  }

  async remove(projectId: string, id: string) {
    if (!(await this.repo.delete(projectId, id)))
      throw TestScheduleErrors.notFound();
  }

  /** "Run now": the same run the schedule would start. The error is the caller's to see. */
  async runNow(m: Membership, projectId: string, id: string) {
    const schedule = await this.get(projectId, id);
    await this.start({ ...schedule, projectId }, m.userId);
    return this.get(projectId, id);
  }

  /**
   * On time, with nobody watching: Slack hears that it started; a failure is kept on the schedule and told to the
   * people who can fix it, and to Slack.
   */
  async startDue(schedule: Startable) {
    let started: Started;
    try {
      started = await this.start(schedule);
    } catch (e) {
      const reason = (e as Error).message;
      this.log.warn(`Schedule ${schedule.id} did not start — ${reason}`);
      await this.notifications.send({
        projectId: schedule.projectId,
        roles: ['owner', 'admin'],
        event: 'run_failed',
        kind: 'fail',
        title: 'A scheduled test run could not start',
        body: `${schedule.name} · ${reason}`,
        href: `/executions?project=${schedule.projectId}&schedules=1`,
      });
      await this.tellSlack(schedule, () => this.notStarted(schedule, reason));
      return;
    }
    await this.tellSlack(schedule, () => this.started(schedule, started));
  }

  /** The run is already on its way (or already failed to start): nothing that goes wrong here may change that. */
  private async tellSlack(
    { id, projectId }: Startable,
    write: () => Promise<string | null>,
  ) {
    try {
      const text = await write();
      if (text) await this.slack.post(projectId, text);
    } catch (e) {
      this.log.warn(`Slack not told about schedule ${id} — ${String(e)}`);
    }
  }

  /** null = nobody wants to hear it */
  private async started(schedule: Startable, { runId, tests }: Started) {
    const { projectId, id, grep } = schedule;
    const project = await this.projects.findById(projectId);
    if (!project) return null;
    const slack = await this.slack.get(project.workspaceId);
    if (!slack.connected || !slack.notifyStarted) return null;
    const [run, { suites }] = await Promise.all([
      this.runs.get(projectId, runId),
      this.get(projectId, id),
    ]);
    const running = scheduledTests({
      suites: suites.map((s) => s.name),
      tag: tagOf(grep),
      pattern: grep,
      tests,
    });
    return startedText(project, run, running, this.appUrl);
  }

  /** Always sent, whatever is chosen in Settings: else the channel only misses a message and cannot know why. */
  private async notStarted(schedule: Startable, reason: string) {
    const { projectId, name } = schedule;
    const project = await this.projects.findById(projectId);
    if (!project) return null;
    const branch =
      schedule.branch ?? (await this.ci.get(projectId))?.defaultBranch ?? null;
    return notStartedText(project, { name, branch }, reason, this.appUrl);
  }

  private async start(schedule: Startable, userId?: string): Promise<Started> {
    const { projectId, id } = schedule;
    const lastRunAt = new Date().toISOString();
    try {
      const started: Started = await this.dispatch(schedule, userId);
      await this.repo.update(projectId, id, {
        lastRunAt,
        lastRunId: started.runId,
        lastError: null,
      });
      return started;
    } catch (e) {
      await this.repo.update(projectId, id, {
        lastRunAt,
        lastError: (e as Error).message.slice(0, 500),
      });
      throw e;
    }
  }

  private async dispatch(schedule: Startable, userId?: string) {
    const { projectId, suiteIds, grep } = schedule;
    const codeTag = tagOf(grep);
    const branch = schedule.branch ?? undefined;
    const as = { trigger: 'schedule' as const, name: schedule.name };
    if (!suiteIds.length && !codeTag)
      return this.ci.trigger(
        projectId,
        { branch },
        userId,
        // only sent when set: a workflow without this input refuses it
        grep ? { grep } : undefined,
        as,
      );
    const project = await this.projects.findById(projectId);
    if (!project) throw ProjectErrors.notFound();
    return this.selection.trigger(
      { workspaceId: project.workspaceId, userId },
      projectId,
      { branch, suiteIds, codeTag },
      as,
    );
  }
}
