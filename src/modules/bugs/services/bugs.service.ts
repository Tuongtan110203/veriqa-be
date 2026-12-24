import { Injectable } from '@nestjs/common';
import { WithMeta } from '../../../common/http/api-response';
import { type Membership, Roles } from '../../workspaces/roles';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service';
import { BugErrors } from '../bugs.errors';
import type {
  BugDraftQuery,
  BugStatus,
  CreateBugCommentDto,
  CreateBugDto,
  ListBugsQuery,
  UpdateBugDto,
} from '../dto/bugs.dto';
import {
  type BugFilters,
  type BugGroup,
  BugsRepository,
} from '../repositories/bugs.repository';
import { BugAttachmentsService } from './bug-attachments.service';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { UnitOfWork } from '../../../db/database.module';
import { VisualService } from '../../visual/services/visual.service';
import { PlanLimitsService } from '../../workspaces/services/plan-limits.service';

const DONE: BugStatus[] = ['resolved', 'closed', 'rejected'];

type Source = {
  title: string;
  description: string;
  environment?: string;
  runId?: string;
  testCaseId?: string;
  resultId?: string;
  failureClusterId?: string;
  stepsToReproduce: string;
  expectedResult: string;
  actualResult: string;
  /** the failed test whose files become the bug's evidence */
  evidenceFrom?: string;
  /** the screenshot it was raised from: its pictures are the evidence instead */
  snapshotId?: string;
};

type Step = { action: string; data: string | null; expected: string };

const numbered = (preconditions: string, steps: Step[]) =>
  join(
    section('Preconditions', preconditions),
    steps
      .map((s, i) => `${i + 1}. ${s.action}${s.data ? ` (${s.data})` : ''}`)
      .join('\n'),
  ).slice(0, 20_000);

const section = (heading: string, text?: string | null) =>
  text?.trim() ? `${heading}\n${text.trim().slice(0, 4000)}` : '';
const join = (...parts: string[]) => parts.filter(Boolean).join('\n\n');

/** Bug tracking of a project. Callers are authorised by ProjectAccessGuard (viewer reads, member writes). */
@Injectable()
export class BugsService {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly bugs: BugsRepository,
    private readonly access: WorkspaceAccessService,
    private readonly files: BugAttachmentsService,
    private readonly realtime: RealtimeService,
    private readonly visual: VisualService,
    private readonly plans: PlanLimitsService,
    private readonly uow: UnitOfWork,
  ) {}

  async list(m: Membership, projectId: string, q: ListBugsQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const { items, total } = await this.bugs.list(
      projectId,
      this.filters(m, q),
      { page, pageSize },
    );
    return new WithMeta(items, { page, pageSize, total });
  }

  /** Matching bugs counted per value of one field (MCP `count` + `group_by`). */
  countBy(m: Membership, projectId: string, q: ListBugsQuery, by: BugGroup) {
    return this.bugs.countBy(projectId, this.filters(m, q), by);
  }

  private filters(m: Membership, q: ListBugsQuery): BugFilters {
    return {
      q: q.q || undefined,
      status: q.status,
      severity: q.severity,
      assigneeId:
        q.assignee === 'me'
          ? undefined
          : q.assignee === 'none'
            ? null
            : q.assignee,
      mineId: q.assignee === 'me' ? m.userId : undefined,
      resultId: q.resultId,
      clusterId: q.clusterId,
      testCaseId: q.testCaseId,
      snapshotId: q.snapshotId,
    };
  }

  async get(projectId: string, bugId: string) {
    const bug = await this.require(projectId, bugId);
    const [comments, attachments] = await Promise.all([
      this.bugs.comments(bugId),
      this.bugs.attachments(bugId),
    ]);
    return { ...bug, comments, attachments };
  }

  /** The values a report from this source starts with, for the form to show. */
  async draft(m: Membership, projectId: string, q: BugDraftQuery) {
    const { evidenceFrom, snapshotId, ...source } = await this.source(
      m,
      projectId,
      q,
    );
    const files = snapshotId
      ? (await this.visual.pictures(projectId, snapshotId)).map((f) => ({
          name: f.name,
          kind: 'image' as const,
          size: f.body.length,
        }))
      : evidenceFrom
        ? await this.bugs.resultFiles(evidenceFrom)
        : [];
    return {
      title: source.title.slice(0, 300),
      description: source.description,
      environment: source.environment ?? '',
      stepsToReproduce: source.stepsToReproduce,
      expectedResult: source.expectedResult,
      actualResult: source.actualResult,
      evidence: files.map(({ name, kind, size }) => ({ name, kind, size })),
    };
  }

  /** A bug raised from a failed test or a cluster takes its title and description from it. */
  async create(m: Membership, projectId: string, dto: CreateBugDto) {
    await this.assertAssignee(m, dto.assigneeId);
    await this.assertAssignee(m, dto.qaAssigneeId);
    const source = await this.source(m, projectId, dto);
    const title = dto.title ?? source.title.slice(0, 300);
    if (!title) throw BugErrors.titleRequired();
    const values = {
      projectId,
      title,
      description: dto.description ?? source.description,
      severity: dto.severity ?? 'medium',
      environment: dto.environment ?? source.environment ?? '',
      priority: dto.priority ?? 'medium',
      stepsToReproduce: dto.stepsToReproduce ?? source.stepsToReproduce,
      expectedResult: dto.expectedResult ?? source.expectedResult,
      actualResult: dto.actualResult ?? source.actualResult,
      foundInVersion: dto.foundInVersion ?? '',
      fixedInVersion: dto.fixedInVersion ?? '',
      assigneeId: dto.assigneeId ?? null,
      // the reporter verifies the fix unless someone else is named
      qaAssigneeId:
        dto.qaAssigneeId === undefined ? m.userId : dto.qaAssigneeId,
      reporterId: m.userId,
      testCaseId: source.testCaseId ?? null,
      runId: source.runId ?? null,
      resultId: source.resultId ?? null,
      failureClusterId: source.failureClusterId ?? null,
      visualSnapshotId: source.snapshotId ?? null,
    };
    const id = await this.uow.run(async (tx) => {
      const bugId = await this.bugs.create(values, tx);
      if (source.snapshotId)
        await this.visual.rejectReported(m, projectId, source.snapshotId, tx);
      return bugId;
    });
    if (dto.copyEvidence !== false) {
      if (source.snapshotId)
        await this.files.addImages(
          m,
          projectId,
          id,
          await this.visual.pictures(projectId, source.snapshotId),
        );
      else if (source.evidenceFrom)
        await this.files.copyFromResult(m, projectId, id, source.evidenceFrom);
    }
    const bug = await this.get(projectId, id);
    await this.tell(m, projectId, bug, 'A bug was assigned to you', [
      dto.assigneeId,
      dto.qaAssigneeId,
    ]);
    this.realtime.emitToWorkspace(m.workspaceId, 'bugs', projectId);
    return bug;
  }

  async update(
    m: Membership,
    projectId: string,
    bugId: string,
    dto: UpdateBugDto,
  ) {
    const bug = await this.require(projectId, bugId);
    await this.assertAssignee(m, dto.assigneeId);
    await this.assertAssignee(m, dto.qaAssigneeId);
    const done = DONE.includes(dto.status ?? bug.status);
    const resolvedAt =
      dto.status === undefined
        ? undefined
        : DONE.includes(dto.status)
          ? (bug.resolvedAt ?? new Date().toISOString())
          : null;
    const values = {
      title: dto.title,
      description: dto.description,
      severity: dto.severity,
      status: dto.status,
      environment: dto.environment,
      assigneeId: dto.assigneeId,
      priority: dto.priority,
      stepsToReproduce: dto.stepsToReproduce,
      expectedResult: dto.expectedResult,
      actualResult: dto.actualResult,
      foundInVersion: dto.foundInVersion,
      fixedInVersion: dto.fixedInVersion,
      qaAssigneeId: dto.qaAssigneeId,
      // an open bug cannot carry a resolution, so reopening clears it
      resolution: done
        ? dto.resolution
        : dto.status || dto.resolution
          ? null
          : undefined,
      resolvedAt,
    };
    if (Object.values(values).some((v) => v !== undefined))
      await this.bugs.update(bugId, values);
    const next = await this.get(projectId, bugId);
    // only what changed: saving the same assignee again tells nobody
    await this.tell(m, projectId, next, 'A bug was assigned to you', [
      dto.assigneeId !== bug.assignee?.id ? dto.assigneeId : null,
      dto.qaAssigneeId !== bug.qaAssignee?.id ? dto.qaAssigneeId : null,
    ]);
    if (dto.status === 'resolved' && bug.status !== 'resolved')
      await this.tell(m, projectId, next, 'A bug is ready to verify', [
        next.qaAssignee?.id,
      ]);
    // the person who found it hears that it was fixed (unless they verify it anyway)
    if (
      dto.status === 'resolved' &&
      bug.status !== 'resolved' &&
      next.reporter?.id !== next.qaAssignee?.id
    )
      await this.tell(m, projectId, next, 'A bug you reported was resolved', [
        next.reporter?.id,
      ]);
    const wasDone = ['resolved', 'closed', 'rejected'].includes(bug.status);
    if (wasDone && (dto.status === 'open' || dto.status === 'in_progress'))
      await this.tell(m, projectId, next, 'A bug was reopened', [
        next.assignee?.id,
      ]);
    this.realtime.emitToWorkspace(m.workspaceId, 'bugs', projectId);
    return next;
  }

  async delete(m: Membership, projectId: string, bugId: string) {
    const bug = await this.require(projectId, bugId);
    this.assertOwnOrAdmin(m, bug.reporter?.id);
    const keys = await this.bugs.attachmentKeys(bugId);
    await this.bugs.delete(bugId);
    await this.files.removeFromStorage(keys);
    this.realtime.emitToWorkspace(m.workspaceId, 'bugs', projectId);
  }

  async comment(
    m: Membership,
    projectId: string,
    bugId: string,
    dto: CreateBugCommentDto,
  ) {
    await this.require(projectId, bugId);
    await this.bugs.addComment(bugId, m.userId, dto.body);
    const bug = await this.get(projectId, bugId);
    await this.tell(m, projectId, bug, 'New comment on a bug', [
      bug.reporter?.id,
      bug.assignee?.id,
      bug.qaAssignee?.id,
    ]);
    this.realtime.emitToWorkspace(m.workspaceId, 'bugs', projectId);
    return bug;
  }

  async deleteComment(
    m: Membership,
    projectId: string,
    bugId: string,
    commentId: string,
  ) {
    await this.require(projectId, bugId);
    const comment = await this.bugs.findComment(bugId, commentId);
    if (!comment) throw BugErrors.commentNotFound();
    this.assertOwnOrAdmin(m, comment.authorId);
    await this.bugs.deleteComment(commentId);
  }

  private tell(
    m: Membership,
    projectId: string,
    bug: { id: string; code: string; title: string },
    title: string,
    to: (string | null | undefined)[],
  ) {
    return this.notifications.send({
      projectId,
      to,
      except: m.userId,
      kind: 'mention',
      event:
        title === 'A bug was assigned to you' ? 'assigned' : 'bug_activity',
      title,
      body: `${bug.code} ${bug.title}`,
      href: `/bugs?project=${projectId}&bug=${bug.id}`,
    });
  }

  private async require(projectId: string, bugId: string) {
    const bug = await this.bugs.find(projectId, bugId);
    if (!bug) throw BugErrors.notFound();
    return bug;
  }

  private assertOwnOrAdmin(m: Membership, ownerId?: string | null) {
    if (ownerId !== m.userId && !Roles.atLeast(m.role, 'admin'))
      throw BugErrors.notAllowed();
  }

  private async assertAssignee(m: Membership, assigneeId?: string | null) {
    if (!assigneeId) return;
    await this.access.require(m.workspaceId, assigneeId).catch(() => {
      throw BugErrors.assigneeNotMember();
    });
  }

  private async source(
    m: Membership,
    projectId: string,
    dto: BugDraftQuery,
  ): Promise<Source> {
    const out: Source = {
      title: '',
      description: '',
      stepsToReproduce: '',
      expectedResult: '',
      actualResult: '',
    };

    if (dto.testCaseId) {
      if (!(await this.bugs.testCaseExists(projectId, dto.testCaseId)))
        throw BugErrors.sourceNotFound();
      out.testCaseId = dto.testCaseId;
    }
    let sampleResultId = dto.resultId;
    if (dto.clusterId) {
      const c = await this.bugs.findCluster(projectId, dto.clusterId);
      if (!c) throw BugErrors.sourceNotFound();
      out.failureClusterId = c.id;
      out.title = c.title;
      out.description = join(
        `Found in failure cluster FA-${c.number}.`,
        section('Error', c.errorMessage),
        section('Stack trace', c.stackTrace),
      );
      sampleResultId ??= await this.bugs.clusterResultId(c.id);
    }
    // The failed test is the most specific source, so it wins over the cluster.
    const r = sampleResultId
      ? await this.bugs.findResult(projectId, sampleResultId)
      : undefined;
    if (dto.resultId && !r) throw BugErrors.sourceNotFound();

    if (r) {
      const steps = await this.bugs.resultSteps(r.id);
      const at = steps.findIndex((s) =>
        ['failed', 'blocked', 'retest'].includes(s.status),
      );
      // reproducing stops at the step that failed
      const path = at < 0 ? steps : steps.slice(0, at + 1);
      out.stepsToReproduce = numbered(r.preconditions, path);
      out.expectedResult =
        [...path].reverse().find((s) => s.expected)?.expected ?? '';
      out.actualResult = (
        r.actualResult ||
        steps[at]?.actual ||
        r.errorMessage?.split('\n')[0] ||
        ''
      ).slice(0, 5000);
      out.environment = r.environment;
      out.evidenceFrom = r.id;
    }
    if (dto.resultId && r) {
      const code = r.caseCode ? `${r.caseCode} ` : '';
      out.resultId = r.id;
      out.runId = r.runId;
      out.testCaseId = r.testCaseId ?? out.testCaseId;
      out.title = `${code}${r.title}`;
      out.description = join(
        `Found in run #${r.runNumber}: ${code}${r.title}`,
        section('Error', r.errorMessage),
        section('Stack trace', r.stackTrace),
      );
    }
    if (dto.snapshotId) {
      await this.plans.assertFeature(m.workspaceId, 'visualRegression');
      const shot = await this.visual.report(projectId, dto.snapshotId);
      if (!shot) throw BugErrors.sourceNotFound();
      // the CI test that took it; a website check has none
      const test = shot.resultId
        ? await this.bugs.findResult(projectId, shot.resultId)
        : undefined;
      return {
        ...out,
        title: shot.title,
        description: shot.description,
        stepsToReproduce: shot.steps,
        expectedResult: shot.expected,
        actualResult: shot.actual,
        environment: test?.environment,
        resultId: test?.id,
        runId: test?.runId,
        testCaseId: test?.testCaseId ?? out.testCaseId,
        snapshotId: shot.id,
      };
    }
    // no steps recorded on the run: take the test case's
    if (!out.stepsToReproduce && out.testCaseId) {
      const steps = await this.bugs.caseSteps(out.testCaseId);
      out.stepsToReproduce = numbered(steps[0]?.preconditions ?? '', steps);
      out.expectedResult ||=
        [...steps].reverse().find((s) => s.expected)?.expected ?? '';
    }
    return out;
  }
}
