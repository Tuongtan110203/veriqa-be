import { Injectable } from '@nestjs/common';
import { WithMeta } from '../../../common/http/api-response';
import { type Executor, UnitOfWork } from '../../../db/database.module';
import type { Membership } from '../../workspaces/roles';
import type {
  BulkUpdateResultsDto,
  ListResultsQuery,
  UpdateResultDto,
  UpdateStepDto,
} from '../dto/results.dto';
import { ExecutionErrors } from '../executions.errors';
import { AttachmentsRepository } from '../repositories/attachments.repository';
import { CommentsRepository } from '../repositories/comments.repository';
import {
  type ResultPatch,
  ResultsRepository,
  type ResultStatus,
} from '../repositories/results.repository';
import {
  type RunChange,
  RunActivityRepository,
} from '../repositories/run-activity.repository';
import { RunsRepository } from '../repositories/runs.repository';
import { RunsService } from './runs.service';
import { NotificationsService } from '../../notifications/services/notifications.service';

const CASE_HISTORY_LIMIT = 50;

const STATUS_LABEL: Record<ResultStatus, string> = {
  not_run: 'Untested',
  passed: 'Passed',
  failed: 'Failed',
  blocked: 'Blocked',
  retest: 'Retest',
  skipped: 'Skipped',
  flaky: 'Flaky',
};
const label = (s: ResultStatus | null | undefined) =>
  s ? STATUS_LABEL[s] : null;
/** Long free text is shortened so the activity feed stays readable. */
const clip = (s: string | null | undefined, n = 200) => {
  const v = (s ?? '').trim();
  if (!v) return null;
  return v.length > n ? `${v.slice(0, n - 1)}…` : v;
};
const testName = (r: { caseCode: string | null; title: string }) =>
  r.caseCode ? `${r.caseCode} · ${r.title}` : r.title;

/**
 * The status a case gets from its steps, or null when the steps don't decide it yet:
 * any failed → failed; else any blocked → blocked; else any retest → retest;
 * all done → passed (or skipped when every step was skipped); some untested → undecided.
 */
export function statusFromSteps(steps: ResultStatus[]): ResultStatus | null {
  if (!steps.length) return null;
  for (const s of ['failed', 'blocked', 'retest'] as const)
    if (steps.includes(s)) return s;
  if (steps.includes('not_run')) return null;
  return steps.every((s) => s === 'skipped') ? 'skipped' : 'passed';
}

/** Executing a manual run: mark tests and steps, assign testers. */
@Injectable()
export class ResultsService {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly runs: RunsRepository,
    private readonly activity: RunActivityRepository,
    private readonly runService: RunsService,
    private readonly results: ResultsRepository,
    private readonly attachments: AttachmentsRepository,
    private readonly comments: CommentsRepository,
    private readonly uow: UnitOfWork,
  ) {}

  async list(
    m: Membership,
    projectId: string,
    runId: string,
    q: ListResultsQuery,
  ) {
    await this.runService.get(projectId, runId);
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 100;
    const { items, total } = await this.results.list(
      runId,
      {
        status: q.status,
        assigneeId:
          q.assignee === 'me'
            ? m.userId
            : q.assignee === 'none'
              ? null
              : q.assignee,
        quarantined: q.quarantined,
        q: q.q,
      },
      { page, pageSize },
    );
    return new WithMeta(items, { page, pageSize, total });
  }

  /** One test of the run: case snapshot, steps, evidence and discussion. */
  async get(projectId: string, runId: string, resultId: string) {
    await this.runService.get(projectId, runId);
    const result = await this.results.findDetail(runId, resultId);
    if (!result) throw ExecutionErrors.resultNotFound();
    const [attachments, comments] = await Promise.all([
      this.attachments.list(resultId),
      this.comments.list(resultId),
    ]);
    return { ...result, attachments, comments };
  }

  async update(
    m: Membership,
    projectId: string,
    runId: string,
    resultId: string,
    dto: UpdateResultDto,
  ) {
    await this.runService.assertAssignee(m, dto.assigneeId);
    await this.inOpenRun(projectId, runId, async (tx) => {
      const row = await this.results.findRow(runId, resultId, tx);
      if (!row) throw ExecutionErrors.resultNotFound();
      const customStatusPatch =
        dto.customStatus !== undefined
          ? { customStatus: dto.customStatus }
          : dto.status !== undefined && dto.status !== row.status
            ? { customStatus: null }
            : {};
      await this.results.update(
        [resultId],
        {
          ...this.statusPatch(m, dto.status),
          ...customStatusPatch,
          actualResult: dto.actualResult,
          assigneeId: dto.assigneeId,
          durationMs: dto.durationMs,
        },
        tx,
      );
      const changes: RunChange[] = [];
      if (dto.status !== undefined && dto.status !== row.status)
        changes.push({
          field: 'Status',
          from: label(row.status),
          to: label(dto.status),
        });
      if (
        dto.customStatus !== undefined &&
        dto.customStatus !== row.customStatus
      )
        changes.push({
          field: 'Custom status',
          from: row.customStatus,
          to: dto.customStatus,
        });
      if (dto.assigneeId !== undefined && dto.assigneeId !== row.assigneeId)
        changes.push({
          field: 'Assignee',
          from: row.assigneeId,
          to: dto.assigneeId,
          kind: 'user',
        });
      if (
        dto.actualResult !== undefined &&
        dto.actualResult !== row.actualResult
      )
        changes.push({
          field: 'Actual result',
          from: clip(row.actualResult),
          to: clip(dto.actualResult),
        });
      if (dto.durationMs !== undefined && dto.durationMs !== row.durationMs)
        changes.push({
          field: 'Duration (ms)',
          from: String(row.durationMs),
          to: String(dto.durationMs),
        });
      if (changes.length)
        await this.activity.record(
          m,
          runId,
          'result.updated',
          { target: testName(row), changes },
          tx,
        );
      return dto.status && row.testCaseId ? [row.testCaseId] : [];
    });
    await this.assigned(m, projectId, runId, dto.assigneeId, 1);
    return this.get(projectId, runId, resultId);
  }

  /** Same status and/or assignee for many tests of the run. Ids outside the run are skipped. */
  async bulkUpdate(
    m: Membership,
    projectId: string,
    runId: string,
    dto: BulkUpdateResultsDto,
  ) {
    await this.runService.assertAssignee(m, dto.assigneeId);
    const updated = await this.inOpenRun(projectId, runId, async (tx) => {
      const rows = await this.results.idsInRun(runId, dto.ids, tx);
      await this.results.update(
        rows.map((r) => r.id),
        { ...this.statusPatch(m, dto.status), assigneeId: dto.assigneeId },
        tx,
      );
      const changes: RunChange[] = [];
      if (dto.status !== undefined)
        changes.push({ field: 'Status', from: null, to: label(dto.status) });
      if (dto.assigneeId !== undefined)
        changes.push({
          field: 'Assignee',
          from: null,
          to: dto.assigneeId,
          kind: 'user',
        });
      if (rows.length && changes.length)
        await this.activity.record(
          m,
          runId,
          'result.bulk_updated',
          { target: `${rows.length} tests`, changes },
          tx,
        );
      return {
        caseIds: dto.status
          ? rows.flatMap((r) => (r.testCaseId ? [r.testCaseId] : []))
          : [],
        count: rows.length,
      };
    });
    await this.assigned(m, projectId, runId, dto.assigneeId, updated.count);
    return { updated: updated.count };
  }

  private async assigned(
    m: Membership,
    projectId: string,
    runId: string,
    assigneeId: string | null | undefined,
    tests: number,
  ) {
    if (!tests) return;
    await this.notifications.send({
      projectId,
      to: [assigneeId],
      except: m.userId,
      kind: 'mention',
      event: 'assigned',
      title: 'Tests assigned to you',
      body: `${tests} tests`,
      href: `/executions/${runId}?project=${projectId}`,
    });
  }

  /**
   * Mark one step. When the steps decide the case (a step failed / blocked, or all are done), the case
   * takes that status; the tester can still override it on the case afterwards.
   */
  async updateStep(
    m: Membership,
    projectId: string,
    runId: string,
    resultId: string,
    stepId: string,
    dto: UpdateStepDto,
  ) {
    await this.inOpenRun(projectId, runId, async (tx) => {
      const row = await this.results.findRow(runId, resultId, tx);
      if (!row) throw ExecutionErrors.resultNotFound();
      const step = await this.results.findStep(resultId, stepId, tx);
      if (!step) throw ExecutionErrors.stepNotFound();
      await this.results.updateStep(
        stepId,
        { status: dto.status, actual: dto.actual, updatedBy: m.userId },
        tx,
      );
      const stepChanges: RunChange[] = [];
      if (dto.status !== undefined && dto.status !== step.status)
        stepChanges.push({
          field: 'Status',
          from: label(step.status),
          to: label(dto.status),
        });
      if (dto.actual !== undefined && dto.actual !== step.actual)
        stepChanges.push({
          field: 'Actual',
          from: clip(step.actual),
          to: clip(dto.actual),
        });
      if (stepChanges.length)
        await this.activity.record(
          m,
          runId,
          'step.updated',
          {
            target: `${testName(row)} › step ${step.position}: ${clip(step.action, 80)}`,
            changes: stepChanges,
          },
          tx,
        );
      if (!dto.status) return [];
      const steps = await this.results.steps(resultId, tx);
      const derived = statusFromSteps(steps.map((s) => s.status));
      if (!derived || derived === row.status) return [];
      await this.results.update([resultId], this.statusPatch(m, derived), tx);
      await this.activity.record(
        m,
        runId,
        'result.updated',
        {
          target: testName(row),
          note: 'Set automatically from its steps',
          changes: [
            { field: 'Status', from: label(row.status), to: label(derived) },
          ],
        },
        tx,
      );
      return row.testCaseId ? [row.testCaseId] : [];
    });
    return this.get(projectId, runId, resultId);
  }

  /** History of a test case across runs, newest first. */
  caseHistory(projectId: string, caseId: string) {
    return this.results.caseHistory(projectId, caseId, CASE_HISTORY_LIMIT);
  }

  /** A status change records who executed the test and when (cleared when set back to Untested). */
  private statusPatch(
    m: Membership,
    status: ResultStatus | undefined,
  ): ResultPatch {
    if (!status) return {};
    const done = status !== 'not_run';
    return {
      status,
      executedBy: done ? m.userId : null,
      executedAt: done ? new Date().toISOString() : null,
    };
  }

  /**
   * Runs `work` in a transaction holding the run's row lock, then recounts the run and refreshes the
   * last result of the cases `work` returns. The run must be manual and not completed.
   */
  private async inOpenRun<T extends string[] | { caseIds: string[] }>(
    projectId: string,
    runId: string,
    work: (tx: Executor) => Promise<T>,
  ): Promise<T> {
    return this.uow.run(async (tx) => {
      const run = await this.runs.lock(projectId, runId, tx);
      if (!run) throw ExecutionErrors.runNotFound();
      if (run.kind !== 'manual') throw ExecutionErrors.notManual();
      if (run.status !== 'running' && run.status !== 'queued')
        throw ExecutionErrors.runClosed();
      const out = await work(tx);
      await this.runs.recount(runId, tx);
      await this.results.refreshCaseLastResult(
        Array.isArray(out) ? out : out.caseIds,
        tx,
      );
      return out;
    });
  }
}
