import { Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BugsService } from '../../bugs/services/bugs.service';
import { BugErrors } from '../../bugs/bugs.errors';
import { ExecutionErrors } from '../../executions/executions.errors';
import { ResultsService } from '../../executions/services/results.service';
import { RunsService } from '../../executions/services/runs.service';
import { FailureAnalysisService } from '../../failure-analysis/services/failure-analysis.service';
import { ProjectErrors } from '../../projects/projects.errors';
import { ProjectsService } from '../../projects/services/projects.service';
import { RequirementErrors } from '../../requirements/requirements.errors';
import { RequirementsService } from '../../requirements/services/requirements.service';
import { SuitesService } from '../../test-management/services/suites.service';
import { TestCasesService } from '../../test-management/services/test-cases.service';
import { TestManagementErrors } from '../../test-management/test-management.errors';
import {
  type Membership,
  type ProjectRole,
  Roles,
} from '../../workspaces/roles';
import { WorkspaceErrors } from '../../workspaces/workspaces.errors';
import { McpErrors } from '../mcp.errors';
import {
  codeNumber,
  invalid,
  type McpContext,
  nodeAt,
  UUID_RE,
} from '../mcp.tool-kit';
import { RunGroupsService } from '../../executions/services/run-groups.service';
import type { PlanFeature } from '../../workspaces/plan-features';
import { PlanLimitsService } from '../../workspaces/services/plan-limits.service';
import { McpRepository } from '../repositories/mcp.repository';

type Project = Awaited<ReturnType<ProjectsService['list']>>[number];

/**
 * Turns what an assistant knows (project keys, case codes, run numbers, suite names, emails) into
 * ids, always inside the caller's workspace and visible projects, and checks write rights.
 */
@Injectable()
export class McpLookupService {
  constructor(
    private readonly projects: ProjectsService,
    private readonly cases: TestCasesService,
    private readonly suites: SuitesService,
    private readonly runs: RunsService,
    private readonly results: ResultsService,
    private readonly bugs: BugsService,
    private readonly requirements: RequirementsService,
    private readonly failures: FailureAnalysisService,
    private readonly repo: McpRepository,
    private readonly runGroups: RunGroupsService,
    private readonly plans: PlanLimitsService,
  ) {}

  /** Active (or archived) projects of the workspace, narrowed to the token's project when it has one. */
  async visibleProjects(ctx: McpContext, archived = false) {
    const all = await this.projects.list(ctx.membership, { archived });
    return ctx.token.projectId
      ? all.filter((p) => p.id === ctx.token.projectId)
      : all;
  }

  async project(
    ctx: McpContext,
    ref: string,
    archived = false,
  ): Promise<Project> {
    const wanted = ref.trim().toLowerCase();
    const found = (await this.visibleProjects(ctx, archived)).find(
      (p) => p.id === wanted || p.key.toLowerCase() === wanted,
    );
    if (!found || found.myRole === 'none') throw ProjectErrors.notFound();
    return found;
  }

  /** The token creator's role in that project; viewers there cannot change anything. */
  writable(ctx: McpContext, p: { myRole: ProjectRole }): Membership {
    if (p.myRole === 'none') throw ProjectErrors.notFound();
    if (p.myRole === 'viewer') throw WorkspaceErrors.insufficientRole('member');
    return { ...ctx.membership, role: p.myRole };
  }

  /** Project admins, for what only they may change in a project. */
  projectAdmin(ctx: McpContext, p: { myRole: ProjectRole }): Membership {
    const m = this.writable(ctx, p);
    if (!Roles.atLeast(m.role, 'admin'))
      throw WorkspaceErrors.insufficientRole('admin');
    return m;
  }

  /**
   * The project, with what the REST route checks first: the caller's role there and the plan of the workspace.
   */
  async scope(
    ctx: McpContext,
    ref: string,
    needs: { role?: 'member' | 'admin'; feature?: PlanFeature } = {},
  ): Promise<{ p: Project; m: Membership }> {
    const p = await this.project(ctx, ref);
    const m =
      needs.role === 'admin'
        ? this.projectAdmin(ctx, p)
        : needs.role === 'member'
          ? this.writable(ctx, p)
          : ctx.membership;
    if (needs.feature)
      await this.plans.assertFeature(ctx.token.workspaceId, needs.feature);
    return { p, m };
  }

  /** Workspace admins only, and not through a token limited to one project. */
  admin(ctx: McpContext) {
    if (ctx.token.projectId || !Roles.atLeast(ctx.membership.role, 'admin'))
      throw WorkspaceErrors.insufficientRole('admin');
    return ctx.membership;
  }

  members(ctx: McpContext) {
    return this.repo.members(ctx.membership.workspaceId);
  }

  /** "me", "none" (→ null), an email or a user id → a member's id. */
  async member(ctx: McpContext, ref: string): Promise<string | null> {
    const wanted = ref.trim().toLowerCase();
    if (wanted === 'none') return null;
    if (wanted === 'me') return ctx.membership.userId;
    const found = (await this.members(ctx)).find(
      (m) => m.id === wanted || m.email.toLowerCase() === wanted,
    );
    if (!found) throw McpErrors.memberNotFound(ref);
    return found.id;
  }

  /** Optional member argument: undefined stays undefined (not changed). */
  async optionalMember(ctx: McpContext, ref: string | undefined) {
    return ref === undefined ? undefined : this.member(ctx, ref);
  }

  /** Case codes ("PAY-12") or ids → ids, in the given order; any unknown one fails the call. */
  async caseIds(
    projectId: string,
    refs: string[],
    includeDeleted = false,
  ): Promise<string[]> {
    const numbers = refs.filter((r) => !UUID_RE.test(r.trim())).map(codeNumber);
    const rows = await this.repo.caseIdsByNumber(
      projectId,
      [...new Set(numbers)],
      includeDeleted,
    );
    return refs.map((ref) => {
      const trimmed = ref.trim();
      if (UUID_RE.test(trimmed)) return trimmed.toLowerCase();
      const found = rows.find((r) => r.number === codeNumber(trimmed));
      if (!found) throw TestManagementErrors.caseNotFound();
      return found.id;
    });
  }

  async caseId(projectId: string, ref: string, includeDeleted = false) {
    return (await this.caseIds(projectId, [ref], includeDeleted))[0];
  }

  /** A suite by id, name or path ("e2e/client/auth"), case-insensitive; "none" → null. */
  async suiteId(projectId: string, ref: string): Promise<string | null> {
    const wanted = ref.trim().toLowerCase();
    if (wanted === 'none') return null;
    const id = nodeAt('suite', await this.suites.list(projectId), ref);
    if (!id) throw TestManagementErrors.suiteNotFound();
    return id;
  }

  /** Suites by id, name or path; "none" is not one. */
  async suiteIds(projectId: string, refs: string[]): Promise<string[]> {
    const ids: string[] = [];
    for (const ref of refs) {
      const id = await this.suiteId(projectId, ref);
      if (!id) throw invalid('Name a suite or folder, not "none".');
      ids.push(id);
    }
    return [...new Set(ids)];
  }

  /** A run group by id, name or path ("client/auth"); "none" → null. Manual and CI runs have their own. */
  async runGroupId(
    projectId: string,
    ref: string,
    kind?: 'manual' | 'automated',
  ): Promise<string | null> {
    if (ref.trim().toLowerCase() === 'none') return null;
    const id = nodeAt(
      'run group',
      await this.runGroups.list(projectId, kind),
      ref,
    );
    if (!id) throw ExecutionErrors.runGroupNotFound();
    return id;
  }

  async optionalSuite(projectId: string, ref: string | undefined) {
    return ref === undefined ? undefined : this.suiteId(projectId, ref);
  }

  /** A run by id or number ("12", "#12", "RUN-12"). */
  run(projectId: string, ref: string) {
    const trimmed = ref.trim();
    return UUID_RE.test(trimmed)
      ? this.runs.get(projectId, trimmed)
      : this.runs.getByNumber(projectId, codeNumber(trimmed));
  }

  /** One test of a run, by result id or by its case code (must be unique in the run). */
  async resultId(
    m: Membership,
    projectId: string,
    runId: string,
    ref: string,
  ): Promise<string> {
    const trimmed = ref.trim();
    if (UUID_RE.test(trimmed)) return trimmed.toLowerCase();
    const { data } = await this.results.list(m, projectId, runId, {
      q: trimmed,
      pageSize: 200,
    });
    const hits = data.filter(
      (r) => r.caseCode?.toLowerCase() === trimmed.toLowerCase(),
    );
    if (!hits.length) throw ExecutionErrors.resultNotFound();
    if (hits.length > 1)
      throw McpErrors.ambiguous(
        'test of this run',
        ref,
        hits.map((h) => `${h.id}${h.browser ? ` (${h.browser})` : ''}`),
      );
    return hits[0].id;
  }

  async bugId(m: Membership, projectId: string, ref: string) {
    const trimmed = ref.trim();
    if (UUID_RE.test(trimmed)) return trimmed.toLowerCase();
    const num = codeNumber(trimmed);
    const { data } = await this.bugs.list(m, projectId, {
      q: `BUG-${num}`,
      pageSize: 100,
    });
    const found = data.find((b) => b.number === num);
    if (!found) throw BugErrors.notFound();
    return found.id;
  }

  async requirementId(projectId: string, ref: string) {
    const trimmed = ref.trim();
    if (UUID_RE.test(trimmed)) return trimmed.toLowerCase();
    const num = codeNumber(trimmed);
    const found = (await this.requirements.list(projectId)).find(
      (r) => r.number === num,
    );
    if (!found) throw RequirementErrors.notFound();
    return found.id;
  }

  async clusterId(projectId: string, ref: string) {
    const trimmed = ref.trim();
    if (UUID_RE.test(trimmed)) return trimmed.toLowerCase();
    return (await this.failures.getByNumber(projectId, codeNumber(trimmed))).id;
  }

  async tag(projectId: string, ref: string) {
    const wanted = ref.trim().replace(/^[#@]/, '').toLowerCase();
    const found = (await this.cases.tagList(projectId)).find(
      (t) => t.id === wanted || t.name.toLowerCase() === wanted,
    );
    if (!found) throw TestManagementErrors.tagNotFound();
    return found;
  }

  async tagId(projectId: string, ref: string) {
    return (await this.tag(projectId, ref)).id;
  }

  /** Validate input against the same rules as the REST API. */
  async dto<T extends object>(cls: new () => T, input: object): Promise<T> {
    const dto = plainToInstance(cls, input);
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    if (errors.length) {
      const fields = errors.flatMap((e) =>
        e.children?.length
          ? e.children.map((c) => `${e.property}.${c.property}`)
          : [e.property],
      );
      throw invalid(`Invalid fields: ${fields.join(', ')}.`);
    }
    return dto;
  }
}
