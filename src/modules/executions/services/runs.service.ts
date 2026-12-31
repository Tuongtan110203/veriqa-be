import { SlackService } from '../../integrations/services/slack.service';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import { WithMeta } from '../../../common/http/api-response';
import { UnitOfWork } from '../../../db/database.module';
import { ProjectsService } from '../../projects/services/projects.service';
import { TokenService } from '../../security/token.service';
import { FileStorage } from '../../storage/file-storage';
import { type Membership, Roles } from '../../workspaces/roles';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service';
import {
  type CreateRunDto,
  type ListRunsQuery,
  MAX_RUN_CASES,
  type RerunDto,
  type UpdateRunDto,
} from '../dto/runs.dto';
import { ExecutionErrors } from '../executions.errors';
import { AttachmentsRepository } from '../repositories/attachments.repository';
import {
  type ResultInsert,
  ResultsRepository,
  type StepInsert,
} from '../repositories/results.repository';
import { RunGroupsRepository } from '../repositories/run-groups.repository';
import {
  type RunChange,
  RunActivityRepository,
} from '../repositories/run-activity.repository';
import {
  type RunFilters,
  type RunGroup,
  type RunRow,
  RunsRepository,
} from '../repositories/runs.repository';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { RealtimeService } from '../../realtime/realtime.service';

/** The longest a run Veriqa asked CI for waits for its results. */
export const CI_ANSWERS_WITHIN_MS = 3 * 60 * 60_000;

const OPEN: RunRow['status'][] = ['queued', 'running'];

/** Test-run use cases. Callers are authorised by ProjectAccessGuard (viewer reads, member writes). */
@Injectable()
export class RunsService {
  private readonly log = new Logger(RunsService.name);

  constructor(
    private readonly notifications: NotificationsService,
    private readonly runs: RunsRepository,
    private readonly activity: RunActivityRepository,
    private readonly runGroups: RunGroupsRepository,
    private readonly results: ResultsRepository,
    private readonly attachments: AttachmentsRepository,
    private readonly storage: FileStorage,
    private readonly access: WorkspaceAccessService,
    private readonly uow: UnitOfWork,
    private readonly slack: SlackService,
    private readonly realtime: RealtimeService,
    private readonly tokens: TokenService,
    private readonly projects: ProjectsService,
    @Inject(authConfig.KEY) private readonly cfg: AuthConfig,
  ) {}

  async list(projectId: string, q: ListRunsQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const { items, total } = await this.runs.list(projectId, this.filters(q), {
      page,
      pageSize,
    });
    return new WithMeta(items, { page, pageSize, total });
  }

  /** Matching runs counted per value of one field (MCP `count` + `group_by`). */
  countBy(projectId: string, q: ListRunsQuery, by: RunGroup) {
    return this.runs.countBy(projectId, this.filters(q), by);
  }

  private filters(q: ListRunsQuery): RunFilters {
    return {
      kind: q.kind,
      status: q.status,
      environment: q.environment,
      runGroupId: q.runGroupId,
      q: q.q,
    };
  }

  /** Ends the runs CI was asked for long ago without sending anything (the job broke before the tests). */
  closeUnanswered() {
    return this.runs.cancelQueued(
      new Date(Date.now() - CI_ANSWERS_WITHIN_MS).toISOString(),
    );
  }

  async get(projectId: string, runId: string) {
    const run = await this.runs.find(projectId, runId);
    if (!run) throw ExecutionErrors.runNotFound();
    return run;
  }

  async getByNumber(projectId: string, number: number) {
    const run = await this.runs.findByNumber(projectId, number);
    if (!run) throw ExecutionErrors.runNotFound();
    return run;
  }

  /** A manual run: the picked cases (and their steps) are copied in, all Untested. */
  async create(m: Membership, projectId: string, dto: CreateRunDto) {
    if (
      !dto.all &&
      !dto.caseIds?.length &&
      !dto.suiteIds?.length &&
      !dto.tags?.length
    )
      throw ExecutionErrors.noCases();
    if (dto.runGroupId) {
      const grp = await this.runGroups.find(projectId, dto.runGroupId);
      if (!grp) throw ExecutionErrors.runGroupNotFound();
      if (grp.kind !== 'manual') throw ExecutionErrors.runGroupKind();
    }
    await this.assertAssignee(m, dto.assigneeId);
    const cases = await this.runs.pickCases(projectId, dto);
    if (!cases.length) throw ExecutionErrors.noCases();
    if (cases.length > MAX_RUN_CASES)
      throw ExecutionErrors.tooManyCases(MAX_RUN_CASES);
    const steps = await this.runs.caseSteps(cases.map((c) => c.id));

    const runId = await this.uow.run(async (tx) => {
      const id = await this.runs.create(
        {
          projectId,
          kind: 'manual',
          name: dto.name,
          description: dto.description ?? '',
          status: 'running',
          trigger: 'manual',
          environment: dto.environment,
          build: dto.build || null,
          runGroupId: dto.runGroupId ?? null,
          triggeredBy: m.userId,
          startedAt: new Date().toISOString(),
        },
        tx,
      );
      const inserted = await this.results.insertMany(
        cases.map((c, i): ResultInsert => ({
          runId: id,
          projectId,
          testCaseId: c.id,
          position: i + 1,
          title: c.title,
          caseCode: c.code,
          suiteName: c.suiteName,
          priority: c.priority,
          preconditions: c.preconditions,
          format: c.format,
          body: c.format === 'steps' ? null : c.body,
          assigneeId: dto.assigneeId ?? null,
        })),
        tx,
      );
      const resultOf = new Map(inserted.map((r) => [r.testCaseId, r.id]));
      const formatOf = new Map(cases.map((c) => [c.id, c.format]));
      await this.results.insertSteps(
        steps
          .filter((s) => formatOf.get(s.caseId) === 'steps')
          .map((s): StepInsert => ({
            resultId: resultOf.get(s.caseId)!,
            position: s.position,
            action: s.action,
            data: s.data,
            expected: s.expected,
          })),
        tx,
      );
      await this.runs.recount(id, tx);
      await this.activity.record(
        m,
        id,
        'run.created',
        { note: `Created run "${dto.name}" with ${cases.length} tests` },
        tx,
      );
      return id;
    });
    await this.notifications.send({
      projectId,
      to: [dto.assigneeId],
      except: m.userId,
      kind: 'mention',
      event: 'assigned',
      title: 'Tests assigned to you',
      body: `${dto.name} · ${cases.length} tests`,
      href: `/executions/${runId}?project=${projectId}`,
    });
    this.realtime.emitToWorkspace(m.workspaceId, 'executions', projectId);
    return this.get(projectId, runId);
  }

  async update(
    m: Membership,
    projectId: string,
    runId: string,
    dto: UpdateRunDto,
  ) {
    const hasNonGroupFields =
      dto.name !== undefined ||
      dto.description !== undefined ||
      dto.environment !== undefined ||
      dto.build !== undefined;
    const run = hasNonGroupFields
      ? await this.requireManual(projectId, runId)
      : await this.runs.find(projectId, runId);
    if (!run) throw ExecutionErrors.runNotFound();
    if (dto.runGroupId) {
      const grp = await this.runGroups.find(projectId, dto.runGroupId);
      if (!grp) throw ExecutionErrors.runGroupNotFound();
      if (grp.kind !== run.kind) throw ExecutionErrors.runGroupKind();
    }
    const changes: RunChange[] = [];
    const diff = (
      field: string,
      from: string | null | undefined,
      to: string | null | undefined,
    ) => {
      if (to === undefined || (from ?? null) === (to ?? null)) return;
      changes.push({ field, from: from ?? null, to: to ?? null });
    };
    diff('Name', run.name, dto.name);
    diff('Description', run.description, dto.description);
    diff('Environment', run.environment, dto.environment);
    diff('Build', run.build, dto.build === '' ? null : dto.build);
    await this.uow.run(async (tx) => {
      await this.runs.update(
        run.id,
        {
          name: dto.name,
          description: dto.description,
          environment: dto.environment,
          build: dto.build === '' ? null : dto.build,
          runGroupId: dto.runGroupId,
        },
        tx,
      );
      if (dto.runGroupId !== undefined && dto.runGroupId !== run.runGroupId)
        changes.push({
          field: 'Run group',
          from: run.runGroupId ? 'Previous group' : null,
          to: dto.runGroupId ? 'New group' : null,
        });
      if (changes.length)
        await this.activity.record(m, run.id, 'run.updated', { changes }, tx);
    });
    return this.get(projectId, runId);
  }

  /** Who did what on this run, newest first. */
  async activityOf(projectId: string, runId: string) {
    await this.get(projectId, runId);
    return this.activity.list(runId);
  }

  /** Close a manual run: passed when nothing failed or is blocked. Untested tests may remain. */
  async complete(m: Membership, projectId: string, runId: string) {
    const actorId = m.userId;
    await this.uow.run(async (tx) => {
      const run = await this.runs.lock(projectId, runId, tx);
      if (!run) throw ExecutionErrors.runNotFound();
      if (run.kind !== 'manual') throw ExecutionErrors.notManual();
      if (!OPEN.includes(run.status)) throw ExecutionErrors.runClosed();
      await this.runs.recount(runId, tx);
      const fresh = (await this.runs.lock(projectId, runId, tx))!;
      const now = new Date();
      const status = fresh.failed + fresh.blocked > 0 ? 'failed' : 'passed';
      await this.runs.update(
        runId,
        {
          status,
          finishedAt: now.toISOString(),
          durationMs: run.startedAt
            ? Math.max(0, now.getTime() - new Date(run.startedAt).getTime())
            : null,
        },
        tx,
      );
      await this.activity.record(
        m,
        runId,
        'run.completed',
        {
          changes: [{ field: 'Run status', from: run.status, to: status }],
          note: `${fresh.passed} passed · ${fresh.failed} failed · ${fresh.blocked} blocked · ${fresh.untested} untested`,
        },
        tx,
      );
    });
    const finished = await this.get(projectId, runId);
    await this.slack.notifyRunFinished(projectId, finished);
    if (finished.status === 'failed')
      await this.notifications.send({
        projectId,
        except: actorId,
        kind: 'fail',
        event: 'run_failed',
        title: 'Test run failed',
        body: `#${finished.number} ${finished.name} · ${finished.failed} failed`,
        href: `/executions/${finished.id}?project=${projectId}`,
      });
    return finished;
  }

  async reopen(m: Membership, projectId: string, runId: string) {
    const run = await this.requireManual(projectId, runId);
    if (OPEN.includes(run.status)) throw ExecutionErrors.runNotClosed();
    await this.uow.run(async (tx) => {
      await this.runs.update(
        run.id,
        { status: 'running', finishedAt: null, durationMs: null },
        tx,
      );
      await this.activity.record(
        m,
        run.id,
        'run.reopened',
        {
          changes: [{ field: 'Run status', from: run.status, to: 'running' }],
          note: 'Reopened a completed run — results can be edited again',
        },
        tx,
      );
    });
    return this.get(projectId, runId);
  }

  /** The creator (member+) or an admin. Files in storage are removed after the rows. */
  async delete(m: Membership, projectId: string, runId: string) {
    const run = await this.get(projectId, runId);
    if (run.createdBy?.id !== m.userId && !Roles.atLeast(m.role, 'admin'))
      throw ExecutionErrors.notYourRun();
    const keys = await this.attachments.keysOfRun(runId);
    await this.uow.run(async (tx) => {
      const caseIds = await this.results.caseIdsOfRun(runId, tx);
      await this.runs.delete(runId, tx);
      await this.activity.record(
        m,
        runId,
        'run.deleted',
        { note: `Deleted run #${run.number} "${run.name}"` },
        tx,
      );
      await this.results.refreshCaseLastResult(caseIds, tx);
    });
    if (keys.length)
      await this.storage
        .delete(keys)
        .catch((e: unknown) =>
          this.log.warn(
            `Run ${runId}: files not removed from storage — ${String(e)}`,
          ),
        );
  }

  /** A new run with the tests that ended with the given statuses (default failed / blocked / retest). */
  async rerun(m: Membership, projectId: string, runId: string, dto: RerunDto) {
    const run = await this.requireManual(projectId, runId);
    const statuses = dto.statuses ?? ['failed', 'blocked', 'retest'];
    const { rows, steps } = await this.results.forRerun(runId, statuses);
    if (!rows.length) throw ExecutionErrors.nothingToRerun();

    const newId = await this.uow.run(async (tx) => {
      const id = await this.runs.create(
        {
          projectId,
          kind: 'manual',
          name: dto.name ?? `${run.name} (rerun)`.slice(0, 200),
          description: run.description,
          status: 'running',
          trigger: 'manual',
          environment: run.environment,
          build: run.build,
          triggeredBy: m.userId,
          rerunOfId: run.id,
          startedAt: new Date().toISOString(),
        },
        tx,
      );
      const inserted = await this.results.insertMany(
        rows.map((r, i) => ({
          runId: id,
          projectId,
          testCaseId: r.testCaseId,
          position: i + 1,
          title: r.title,
          caseCode: r.caseCode,
          suiteName: r.suiteName,
          priority: r.priority,
          preconditions: r.preconditions,
          format: r.format,
          body: r.body,
          assigneeId: r.assigneeId,
        })),
        tx,
      );
      // Positions are 1..n in `rows` order, so they pair old results with the new ones.
      const byPosition = new Map(inserted.map((r) => [r.position, r.id]));
      const newOf = new Map(rows.map((r, i) => [r.id, byPosition.get(i + 1)!]));
      await this.results.insertSteps(
        steps.map((s) => ({
          resultId: newOf.get(s.resultId)!,
          position: s.position,
          action: s.action,
          data: s.data,
          expected: s.expected,
        })),
        tx,
      );
      await this.runs.recount(id, tx);
      await this.activity.record(
        m,
        id,
        'run.created',
        { note: `Rerun of "${run.name}" with ${rows.length} tests` },
        tx,
      );
      return id;
    });
    return this.get(projectId, newId);
  }

  /** The run, which must be manual (automated runs belong to the CI reporter). */
  async requireManual(projectId: string, runId: string) {
    const run = await this.get(projectId, runId);
    if (run.kind !== 'manual') throw ExecutionErrors.notManual();
    return run;
  }

  async assertAssignee(m: Membership, assigneeId: string | null | undefined) {
    if (!assigneeId || assigneeId === m.userId) return;
    try {
      await this.access.require(m.workspaceId, assigneeId);
    } catch {
      throw ExecutionErrors.assigneeNotMember();
    }
  }

  async createShareLink(projectId: string, runId: string) {
    await this.get(projectId, runId);
    const encoded = Buffer.from(
      JSON.stringify({ p: projectId, r: runId }),
      'utf8',
    ).toString('base64url');
    const sig = this.tokens.hash('run_share', encoded);
    const token = `${encoded}.${sig}`;
    return {
      token,
      shareUrl: `${this.cfg.appUrl.replace(/\/$/, '')}/share/run/${token}`,
    };
  }

  async getPublicReport(token: string) {
    const dot = token.indexOf('.');
    if (dot <= 0) throw ExecutionErrors.runNotFound();
    const encoded = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const expected = this.tokens.hash('run_share', encoded);
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(sig, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw ExecutionErrors.runNotFound();
    }

    let parsed: { p?: string; r?: string };
    try {
      parsed = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8'),
      ) as { p?: string; r?: string };
    } catch {
      throw ExecutionErrors.runNotFound();
    }
    if (!parsed.p || !parsed.r) throw ExecutionErrors.runNotFound();

    const [project, run, results] = await Promise.all([
      this.projects.findById(parsed.p),
      this.get(parsed.p, parsed.r),
      this.results.list(parsed.r, {}, { page: 1, pageSize: 200 }),
    ]);

    return {
      project: project
        ? { key: project.key, name: project.name }
        : { key: '', name: '' },
      run: {
        id: run.id,
        number: run.number,
        name: run.name,
        kind: run.kind,
        status: run.status,
        environment: run.environment,
        branch: run.branch,
        build: run.build,
        total: run.total,
        passed: run.passed,
        failed: run.failed,
        blocked: run.blocked,
        flaky: run.flaky,
        skipped: run.skipped,
        untested: run.untested,
        durationMs: run.durationMs,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
      },
      results: results.items.map((r) => ({
        id: r.id,
        caseCode: r.caseCode,
        title: r.title,
        status: r.status,
        durationMs: r.durationMs,
        errorMessage: null as string | null,
      })),
    };
  }
}
