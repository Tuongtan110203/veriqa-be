import { uploadedName } from '../../storage/file-types';
import {
  VISUAL_FILE,
  VisualCaptureService,
} from '../../visual/services/visual-capture.service';
import { COVERAGE_FILE } from '../coverage-file';
import { CaseCoverageService } from './case-coverage.service';
import { SlackService } from '../../integrations/services/slack.service';
import { Injectable } from '@nestjs/common';
import { UnitOfWork } from '../../../db/database.module';
import type { resultAttachments } from '../../../db/schema';
import type { AuthenticatedApiToken } from '../../api-tokens/services/api-tokens.service';
import { FlakyService } from '../../failure-analysis/services/flaky.service';
import { FailureAutoService } from '../../failure-analysis/services/failure-auto.service';
import { ProjectErrors } from '../../projects/projects.errors';
import { ProjectsService } from '../../projects/services/projects.service';
import type {
  FinishIngestRunDto,
  INGEST_TRIGGERS,
  IngestResultsBatchDto,
  RunReportLinkDto,
  StartIngestRunDto,
} from '../dto/ingest.dto';
import { ExecutionErrors } from '../executions.errors';
import {
  ResultsRepository,
  type ResultStatus,
} from '../repositories/results.repository';
import { RunGroupsRepository } from '../repositories/run-groups.repository';
import { RunsRepository } from '../repositories/runs.repository';
import { CiSelectionService } from './ci-selection.service';
import { EvidenceService, type UploadedFile } from './evidence.service';
import { ResultLinkingService } from './result-linking.service';
import { RunEvents } from '../run-events';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { PlanLimitsService } from '../../workspaces/services/plan-limits.service';

type AttachmentKind = (typeof resultAttachments.$inferSelect)['kind'];

/** The reporter announces itself when the tests start, soon after Veriqa asked CI for a run. */
const CLAIM_WITHIN_MS = 30 * 60_000;

/** CI/Reporter ingest use cases for automated runs. */
interface Attempt {
  title: string;
  suiteName: string | null;
  filePath: string | null;
  browser: string | null;
  status: ResultStatus;
  retries: number;
  durationMs: number;
  errorMessage: string | null;
  stackTrace: string | null;
  stdout: string | null;
  executedAt: string | null;
}

const isSameTest = (a: Attempt, b: Attempt) =>
  a.title === b.title &&
  a.suiteName === b.suiteName &&
  a.filePath === b.filePath &&
  a.browser === b.browser;

/** What a retry replaces of the attempt before it. */
const lastAttempt = <T extends Attempt>(row: T) => ({
  status: row.status as T['status'],
  retries: row.retries,
  durationMs: row.durationMs,
  errorMessage: row.errorMessage,
  stackTrace: row.stackTrace,
  stdout: row.stdout,
  executedAt: row.executedAt,
});

/** A test that passed on a retry keeps the error of the attempt that failed: it says why the test is flaky. */
const keepsFirstError = (row: Attempt) =>
  row.status === 'flaky' && !row.errorMessage;

@Injectable()
export class IngestService {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly events: RunEvents,
    private readonly uow: UnitOfWork,
    private readonly runs: RunsRepository,
    private readonly runGroups: RunGroupsRepository,
    private readonly results: ResultsRepository,
    private readonly evidence: EvidenceService,
    private readonly projects: ProjectsService,
    private readonly flaky: FlakyService,
    private readonly slack: SlackService,
    private readonly visual: VisualCaptureService,
    private readonly coverage: CaseCoverageService,
    private readonly realtime: RealtimeService,
    private readonly plans: PlanLimitsService,
    private readonly failureAuto: FailureAutoService,
    private readonly selection: CiSelectionService,
    private readonly linking: ResultLinkingService,
  ) {}

  async startRun(
    token: AuthenticatedApiToken,
    projectId: string,
    dto: StartIngestRunDto,
  ) {
    const project = await this.projects.findById(projectId);
    if (!project || project.workspaceId !== token.workspaceId) {
      throw ProjectErrors.notFound();
    }

    return this.openRun(projectId, dto, {
      apiTokenId: token.id,
      trigger: dto.trigger ?? 'ci',
      claimWithinMs: CLAIM_WITHIN_MS,
    });
  }

  /**
   * The automated run results will go into: the one Veriqa itself asked CI for, if it has been waiting for less than
   * `claimWithinMs`, else a new one.
   */
  async openRun(
    projectId: string,
    dto: StartIngestRunDto,
    by: {
      trigger: (typeof INGEST_TRIGGERS)[number];
      apiTokenId?: string;
      triggeredBy?: string;
      claimWithinMs?: number;
    },
  ) {
    const project = await this.projects.findById(projectId);
    if (!project) throw ProjectErrors.notFound();
    const startedAt = dto.startedAt ?? new Date().toISOString();
    const environment = dto.environment ?? project.defaultEnvironment;
    let runGroupId: string | null = null;
    if (dto.runGroupId) {
      const grp = await this.runGroups.find(projectId, dto.runGroupId);
      if (grp?.kind === 'automated') runGroupId = grp.id;
    } else if (dto.runGroup) {
      runGroupId = await this.runGroups.resolveAutomatedGroupByPath(
        projectId,
        dto.runGroup,
      );
    }

    const claimedId = by.claimWithinMs
      ? await this.runs.claimQueuedCiRun(
          projectId,
          dto.branch ?? null,
          new Date(Date.now() - by.claimWithinMs).toISOString(),
          {
            name: dto.name,
            description: dto.description ?? '',
            environment,
            build: dto.build ?? null,
            branch: dto.branch ?? null,
            commitSha: dto.commitSha ?? null,
            ciProvider: dto.ciProvider ?? null,
            ciUrl: dto.ciUrl ?? null,
            browsers: dto.browsers ?? [],
            apiTokenId: by.apiTokenId ?? null,
            startedAt,
            ...(runGroupId ? { runGroupId } : {}),
          },
        )
      : null;

    const id =
      claimedId ??
      (await this.runs.create({
        projectId,
        kind: 'automated',
        name: dto.name,
        description: dto.description ?? '',
        status: 'running',
        trigger: by.trigger,
        environment,
        build: dto.build ?? null,
        branch: dto.branch ?? null,
        commitSha: dto.commitSha ?? null,
        ciProvider: dto.ciProvider ?? null,
        ciUrl: dto.ciUrl ?? null,
        browsers: dto.browsers ?? [],
        apiTokenId: by.apiTokenId ?? null,
        triggeredBy: by.triggeredBy ?? null,
        rerunOfId: null,
        runGroupId,
        startedAt,
      }));

    return await this.runs.find(projectId, id);
  }

  async ingestResults(
    projectId: string,
    runId: string,
    dto: IngestResultsBatchDto,
    /** false: the results are final, two of the same name are two tests */
    { mergeRetries = true }: { mergeRetries?: boolean } = {},
  ) {
    return this.uow.run(async (tx) => {
      const run = await this.runs.lock(projectId, runId, tx);
      if (!run) throw ExecutionErrors.runNotFound();
      if (run.kind !== 'automated') throw ExecutionErrors.notAutomated();
      if (run.status !== 'running' && run.status !== 'queued') {
        throw ExecutionErrors.runClosed();
      }

      const codes = dto.results
        .map((r) => r.caseCode)
        .filter((c): c is string => Boolean(c));
      const explicitIds = dto.results
        .map((r) => r.testCaseId)
        .filter((id): id is string => Boolean(id));
      const { byCode, byId } = await this.results.resolveCases(
        projectId,
        codes,
        explicitIds,
        tx,
      );

      const byTitle = await this.selection.casesOfTitles(
        projectId,
        dto.results.map((r) => r.title),
        tx,
      );

      let pos = await this.results.nextPosition(runId, tx);
      const now = new Date().toISOString();

      const rows = dto.results.map((item) => {
        const matched =
          (item.testCaseId ? byId.get(item.testCaseId) : undefined) ??
          (item.caseCode
            ? byCode.get(item.caseCode.toUpperCase())
            : undefined) ??
          byTitle.get(item.title);

        return {
          runId,
          projectId,
          testCaseId: matched?.id ?? null,
          position: pos++,
          title: item.title,
          caseCode: matched?.code ?? item.caseCode ?? null,
          suiteName: item.suiteName ?? null,
          priority: matched?.priority ?? null,
          preconditions: '',
          format: null,
          body: null,
          filePath: item.filePath ?? null,
          line: item.line ?? null,
          browser: item.browser ?? null,
          status: item.status,
          durationMs: item.durationMs ?? 0,
          retries: item.retries ?? 0,
          errorMessage: item.errorMessage ?? null,
          stackTrace: item.stackTrace ?? null,
          stdout: item.stdout ?? null,
          startedAt: item.startedAt ?? null,
          executedAt:
            item.executedAt ?? (item.status !== 'not_run' ? now : null),
          assigneeId: null,
          quarantined: matched?.quarantined ?? false,
        };
      });

      // the answer names one result per line sent, in the same order: the reporter attaches files by it
      const inserted: Array<{ id: string; testCaseId: string | null }> = [];
      const toInsertRows: typeof rows = [];
      const toInsertIndexes: number[] = [];
      const placeOf = new Map<number, number>();

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const dtoItem = dto.results[i];
        if (mergeRetries && row.retries > 0) {
          // CI sends every attempt of a retried test, often all of them at once: they are one test
          const place = toInsertRows.findIndex(
            (r) => isSameTest(r, row) && r.retries < row.retries,
          );
          if (place >= 0) {
            const first = toInsertRows[place];
            toInsertRows[place] = {
              ...first,
              ...lastAttempt(row),
              ...(keepsFirstError(row) && {
                errorMessage: first.errorMessage,
                stackTrace: first.stackTrace,
              }),
            };
            toInsertIndexes[place] = i;
            placeOf.set(i, place);
            continue;
          }
          const prev = await this.results.findRetryTarget(runId, row, tx);
          if (prev) {
            const { errorMessage, stackTrace, ...rest } = lastAttempt(row);
            inserted[i] = await this.results.replaceRetryResult(
              prev.id,
              keepsFirstError(row)
                ? rest
                : { ...rest, errorMessage, stackTrace },
              (dtoItem.steps ?? []).map((s, sIdx) => ({
                position: sIdx + 1,
                action: s.action,
                status: s.status,
                actual: s.actual ?? '',
              })),
              tx,
            );
            continue;
          }
        }
        placeOf.set(i, toInsertRows.length);
        toInsertRows.push(row);
        toInsertIndexes.push(i);
      }

      if (toInsertRows.length > 0) {
        const created = await this.results.insertMany(toInsertRows, tx);
        for (const [i, place] of placeOf) inserted[i] = created[place];
        const stepRows = created.flatMap((ins, idx) =>
          (dto.results[toInsertIndexes[idx]].steps ?? []).map((s, sIdx) => ({
            resultId: ins.id,
            position: sIdx + 1,
            action: s.action,
            data: null,
            expected: '',
            status: s.status,
            actual: s.actual ?? '',
          })),
        );
        if (stepRows.length) {
          await this.results.insertSteps(stepRows, tx);
        }
      }

      await this.runs.recount(runId, tx);
      const browsersFromResults = await this.results.browsersOfRun(runId, tx);
      const mergedBrowsers = [
        ...new Set([...(run.browsers ?? []), ...browsersFromResults]),
      ];
      if (mergedBrowsers.length !== (run.browsers?.length ?? 0)) {
        await this.runs.update(runId, { browsers: mergedBrowsers }, tx);
      }

      const linkedCaseIds = [
        ...new Set(
          inserted
            .map((r) => r.testCaseId)
            .filter((id): id is string => Boolean(id)),
        ),
      ];
      await this.results.refreshCaseLastResult(linkedCaseIds, tx);

      const updatedRun = await this.runs.find(projectId, runId, tx);
      return { inserted, run: updatedRun };
    });
  }

  async uploadAttachment(
    projectId: string,
    runId: string,
    resultId: string,
    file: UploadedFile | undefined,
    kind?: AttachmentKind,
  ) {
    const run = await this.runs.find(projectId, runId);
    if (!run) throw ExecutionErrors.runNotFound();
    if (run.kind !== 'automated') throw ExecutionErrors.notAutomated();
    if (run.status !== 'running' && run.status !== 'queued') {
      throw ExecutionErrors.runClosed();
    }
    const result = await this.results.findRow(runId, resultId);
    if (!result) throw ExecutionErrors.resultNotFound();

    const stored = await this.evidence.uploadFromCi(
      projectId,
      runId,
      resultId,
      file,
      kind,
    );
    // `<name>.visual.png` is also checked against the approved screenshot
    const name = file ? uploadedName(file.originalname) : '';
    // (only on plans with Visual Regression; the file stays an ordinary attachment otherwise)
    if (
      file &&
      VISUAL_FILE.test(name) &&
      (await this.plans.projectHasFeature(projectId, 'visualRegression'))
    )
      await this.visual.capture(projectId, runId, resultId, name, file.buffer);
    if (file && result.testCaseId && COVERAGE_FILE.test(name))
      await this.coverage.record(result.testCaseId, file.buffer);
    return stored;
  }

  /** Published after the tests, by a step that knows the CI job but not the run. */
  async linkReport(projectId: string, dto: RunReportLinkDto) {
    const runs = await this.runs.setReportUrl(
      projectId,
      dto.ciUrl,
      dto.reportUrl,
    );
    if (!runs) throw ExecutionErrors.runNotFound();
    return { runs };
  }

  async finishRun(
    projectId: string,
    runId: string,
    dto: FinishIngestRunDto,
    /** quiet: no Slack message and no notifications */
    { quiet = false }: { quiet?: boolean } = {},
  ) {
    const finished = await this.uow.run(async (tx) => {
      const run = await this.runs.lock(projectId, runId, tx);
      if (!run) throw ExecutionErrors.runNotFound();
      if (run.kind !== 'automated') throw ExecutionErrors.notAutomated();
      if (run.status !== 'running' && run.status !== 'queued') {
        throw ExecutionErrors.runClosed();
      }

      await this.runs.recount(runId, tx);
      const current = await this.runs.find(projectId, runId, tx);

      const finishedAt = dto.finishedAt ?? new Date().toISOString();
      let status = dto.status ?? (current.failed > 0 ? 'failed' : 'passed');
      // Playwright knows nothing about quarantine and reports the run as failed: when only
      // quarantined tests failed, the run passed as far as Veriqa is concerned
      if (
        status === 'failed' &&
        current.failed + current.blocked === 0 &&
        (await this.results.hasQuarantinedFailure(runId, tx))
      )
        status = 'passed';

      let durationMs = dto.durationMs;
      if (durationMs === undefined && current.startedAt) {
        durationMs = Math.max(
          0,
          new Date(finishedAt).getTime() -
            new Date(current.startedAt).getTime(),
        );
      }

      const inferredGroupId = !run.runGroupId
        ? await this.runGroups.resolveAutomatedGroupForRun(projectId, runId, tx)
        : null;

      await this.runs.update(
        runId,
        {
          status,
          finishedAt,
          durationMs: durationMs ?? current.durationMs ?? 0,
          ...(inferredGroupId ? { runGroupId: inferredGroupId } : {}),
        },
        tx,
      );

      return await this.runs.find(projectId, runId, tx);
    });
    await this.linking.linkQuietly(projectId);
    await this.flaky.recompute(projectId);
    if (!quiet) await this.slack.notifyRunFinished(projectId, finished);
    this.events.ciRunFinished({ projectId, runId, failed: finished.failed });
    // group the failures (and explain them, if the project asked) without making CI wait
    if (finished.failed)
      void this.failureAuto.afterRun({
        projectId,
        runId,
        failed: finished.failed,
      });
    if (!quiet && finished && finished.status === 'failed')
      await this.notifications.send({
        projectId,
        kind: 'fail',
        event: 'run_failed',
        title: 'CI run failed',
        body: `#${finished.number} ${finished.name} · ${finished.failed} failed`,
        href: `/executions/${finished.id}?project=${projectId}`,
      });
    const changed = finished ? await this.visual.changedInRun(runId) : 0;
    if (changed)
      await this.notifications.send({
        projectId,
        roles: ['owner', 'admin', 'member'],
        kind: 'fail',
        event: 'run_failed',
        title: 'Visual changes need review',
        body: `#${finished.number} ${finished.name} · ${changed} screenshots changed`,
        href: `/visual-regression?project=${projectId}`,
      });
    await this.realtime.emitForProject(projectId, 'executions');
    return finished;
  }
}
