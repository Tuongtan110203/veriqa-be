import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from 'drizzle-orm';
import { type Database, InjectDb } from '../../../db/database.module';
import {
  aiJobs,
  bugAttachments,
  bugs,
  failureClusters,
  projectMembers,
  projects,
  requirements,
  requirementTestCases,
  resultAttachments,
  suites,
  testCases,
  testResults,
  testRuns,
  testSteps,
  workspaceMembers,
  workspaces,
} from '../../../db/schema';
import { aiTurnWeight, WORKSPACE_PLANS } from '../../workspaces/plans';
import { type Membership, Roles } from '../../workspaces/roles';
import { AssistantRagService } from './assistant-rag.service';

export interface AssistantToolSpec {
  name: string;
  description: string;
  args: Record<string, string>;
}

export const ASSISTANT_TOOLS: AssistantToolSpec[] = [
  {
    name: 'get_billing_usage',
    description:
      'Get live workspace billing plan, monthly AI turns used/limit, storage bytes/MB used, file count, editors, viewers, active projects, and test case count.',
    args: {},
  },
  {
    name: 'search_test_cases',
    description:
      'Search live (non-archived) test cases in visible projects by keyword, project name/key, or automated flag.',
    args: {
      query: 'optional keyword matching title or code',
      project: 'optional project name or key',
      automated: 'optional boolean',
      limit: 'optional number (default 10, max 20)',
    },
  },
  {
    name: 'get_test_case_detail',
    description:
      'Get full details of one test case (preconditions, steps, expected results, suite, priority, status, automated) by its code (e.g. SD100360) or numeric part.',
    args: {
      code: 'required test case code or number',
    },
  },
  {
    name: 'list_recent_runs',
    description:
      'List recent test runs with status, environment, branch, passed, failed, and total counts.',
    args: {
      project: 'optional project name or key',
      status: 'optional passed | failed | running | queued',
      limit: 'optional number (default 10, max 20)',
    },
  },
  {
    name: 'get_run_details',
    description:
      'Get details and failed test results (with error messages) for a specific test run number.',
    args: {
      runNumber: 'required run number (integer)',
    },
  },
  {
    name: 'list_failures',
    description:
      'List recent failure clusters with classification, status, occurrences, and error message.',
    args: {
      project: 'optional project name or key',
      limit: 'optional number (default 10, max 20)',
    },
  },
  {
    name: 'list_requirements',
    description:
      'List requirements in visible projects and whether each requirement has linked test cases.',
    args: {
      project: 'optional project name or key',
      query: 'optional keyword in title',
      limit: 'optional number (default 10, max 20)',
    },
  },
  {
    name: 'list_archived_cases',
    description:
      'Get total count and recent preview of archived (soft-deleted) test cases in visible projects.',
    args: {
      project: 'optional project name or key',
      limit: 'optional number (default 10, max 20)',
    },
  },
  {
    name: 'search_docs',
    description:
      'Semantically search Veriqa documentation, setup guides (EN & VI), screen directory, RBAC, and billing guides. Use this for deeper how-to, setup, Playwright convention, CI/CD, Testomat.io import, PR Impact, Self-Healing, Visual Regression, or AI Explorer questions.',
    args: {
      query: 'required search query in EN or VI',
      limit: 'optional number (default 5, max 8)',
    },
  },
];

const clampLimit = (v: unknown, def = 10, max = 20) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return def;
  return Math.min(max, Math.round(n));
};

/**
 * Read-only tools that Veriqa Assistant can invoke during a conversation.
 * Every query is strictly scoped to the caller's workspace and visible projects.
 */
@Injectable()
export class AssistantToolsService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly rag: AssistantRagService,
  ) {}

  async execute(
    m: Membership,
    toolName: string,
    args: Record<string, unknown> = {},
  ): Promise<unknown> {
    const visibleToUserId = Roles.atLeast(m.role, 'admin')
      ? undefined
      : m.userId;

    switch (toolName) {
      case 'get_billing_usage':
        return this.getBillingUsage(m.workspaceId);
      case 'search_test_cases':
        return this.searchTestCases(m.workspaceId, visibleToUserId, args);
      case 'get_test_case_detail':
        return this.getTestCaseDetail(m.workspaceId, visibleToUserId, args);
      case 'list_recent_runs':
        return this.listRecentRuns(m.workspaceId, visibleToUserId, args);
      case 'get_run_details':
        return this.getRunDetails(m.workspaceId, visibleToUserId, args);
      case 'list_failures':
        return this.listFailures(m.workspaceId, visibleToUserId, args);
      case 'list_requirements':
        return this.listRequirements(m.workspaceId, visibleToUserId, args);
      case 'list_archived_cases':
        return this.listArchivedCases(m.workspaceId, visibleToUserId, args);
      case 'search_docs': {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (!query) return { error: 'Missing required argument: query' };
        const hits = await this.rag.search(query, clampLimit(args.limit, 5, 8));
        return { query, hits };
      }
      default:
        return { error: `Unknown tool: ${toolName}` };
    }
  }

  private async visibleProjects(
    workspaceId: string,
    visibleToUserId?: string,
    projectFilter?: unknown,
  ) {
    const conds = [
      eq(projects.workspaceId, workspaceId),
      isNull(projects.archivedAt),
    ];
    if (visibleToUserId) {
      conds.push(
        sql`not exists (select 1 from ${projectMembers} pm where pm.project_id = "projects"."id" and pm.user_id = ${visibleToUserId} and pm.hidden)`,
      );
    }
    const filter =
      typeof projectFilter === 'string' ? projectFilter.trim() : '';
    if (filter) {
      const pattern = `%${filter}%`;
      const f = or(ilike(projects.name, pattern), ilike(projects.key, pattern));
      if (f) conds.push(f);
    }
    return this.db
      .select({ id: projects.id, key: projects.key, name: projects.name })
      .from(projects)
      .where(and(...conds))
      .limit(30);
  }

  private async getBillingUsage(workspaceId: string) {
    const [ws] = await this.db
      .select({
        name: workspaces.name,
        plan: workspaces.plan,
        planCycle: workspaces.planCycle,
        planExpiresAt: workspaces.planExpiresAt,
      })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);
    if (!ws) return { error: 'Workspace not found' };

    const expired =
      ws.plan !== 'free' &&
      ws.planExpiresAt &&
      new Date(ws.planExpiresAt).getTime() < Date.now();
    const effectivePlanId = expired ? 'free' : ws.plan;
    const planDef = WORKSPACE_PLANS[effectivePlanId];

    const [members, projCounts, tcCount, aiRows, reqSto, resSto, bugSto] =
      await Promise.all([
        this.db
          .select({
            editors: sql<number>`count(*) filter (where ${workspaceMembers.role} in ('owner', 'admin', 'member'))::int`,
            viewers: sql<number>`count(*) filter (where ${workspaceMembers.role} = 'viewer')::int`,
          })
          .from(workspaceMembers)
          .where(eq(workspaceMembers.workspaceId, workspaceId)),
        this.db
          .select({
            active: sql<number>`count(*) filter (where ${projects.archivedAt} is null)::int`,
            archived: sql<number>`count(*) filter (where ${projects.archivedAt} is not null)::int`,
          })
          .from(projects)
          .where(eq(projects.workspaceId, workspaceId)),
        this.db
          .select({ count: sql<number>`count(*)::int` })
          .from(testCases)
          .innerJoin(projects, eq(projects.id, testCases.projectId))
          .where(
            and(
              eq(projects.workspaceId, workspaceId),
              isNull(testCases.deletedAt),
            ),
          ),
        this.db
          .select({ kind: aiJobs.kind, jobs: sql<number>`count(*)::int` })
          .from(aiJobs)
          .where(
            and(
              eq(aiJobs.workspaceId, workspaceId),
              gteSqlMonthStart(aiJobs.createdAt),
            ),
          )
          .groupBy(aiJobs.kind),
        this.db
          .select({
            bytes: sql<string>`coalesce(sum(${requirements.fileSizeBytes}), 0)`,
            files: sql<number>`count(${requirements.fileSizeBytes})::int`,
          })
          .from(requirements)
          .innerJoin(projects, eq(projects.id, requirements.projectId))
          .where(eq(projects.workspaceId, workspaceId)),
        this.db
          .select({
            bytes: sql<string>`coalesce(sum(${resultAttachments.sizeBytes}), 0)`,
            files: sql<number>`count(*)::int`,
          })
          .from(resultAttachments)
          .innerJoin(
            testResults,
            eq(testResults.id, resultAttachments.resultId),
          )
          .innerJoin(projects, eq(projects.id, testResults.projectId))
          .where(eq(projects.workspaceId, workspaceId)),
        this.db
          .select({
            bytes: sql<string>`coalesce(sum(${bugAttachments.sizeBytes}), 0)`,
            files: sql<number>`count(*)::int`,
          })
          .from(bugAttachments)
          .innerJoin(bugs, eq(bugs.id, bugAttachments.bugId))
          .innerJoin(projects, eq(projects.id, bugs.projectId))
          .where(eq(projects.workspaceId, workspaceId)),
      ]);

    let turnsUsed = 0;
    let jobsThisMonth = 0;
    for (const r of aiRows) {
      jobsThisMonth += r.jobs;
      turnsUsed += r.jobs * aiTurnWeight(r.kind);
    }
    const storageBytes =
      Number(reqSto[0]?.bytes ?? 0) +
      Number(resSto[0]?.bytes ?? 0) +
      Number(bugSto[0]?.bytes ?? 0);
    const fileCount =
      (reqSto[0]?.files ?? 0) +
      (resSto[0]?.files ?? 0) +
      (bugSto[0]?.files ?? 0);

    return {
      workspaceName: ws.name,
      plan: effectivePlanId,
      planCycle: expired ? null : ws.planCycle,
      planExpiresAt: expired ? null : ws.planExpiresAt,
      editors: members[0]?.editors ?? 0,
      editorsLimit: planDef.limits.editors ?? 'unlimited',
      viewers: members[0]?.viewers ?? 0,
      activeProjects: projCounts[0]?.active ?? 0,
      projectsLimit: planDef.limits.projects ?? 'unlimited',
      testCases: tcCount[0]?.count ?? 0,
      testCasesLimit: planDef.limits.testCases ?? 'unlimited',
      aiTurnsUsed: Number(turnsUsed.toFixed(1)),
      aiTurnsLimit: planDef.limits.aiTurnsPerMonth ?? 'unlimited',
      aiJobsThisMonth: jobsThisMonth,
      storageUsedMb: Number((storageBytes / (1024 * 1024)).toFixed(3)),
      storageLimitGb:
        planDef.limits.storageBytes !== null
          ? Math.round(planDef.limits.storageBytes / (1024 * 1024 * 1024))
          : 'unlimited',
      fileCount,
    };
  }

  private async searchTestCases(
    workspaceId: string,
    visibleToUserId: string | undefined,
    args: Record<string, unknown>,
  ) {
    const projs = await this.visibleProjects(
      workspaceId,
      visibleToUserId,
      args.project,
    );
    if (!projs.length) return { cases: [], total: 0 };
    const projectIds = projs.map((p) => p.id);

    const conds = [
      inArray(testCases.projectId, projectIds),
      isNull(testCases.deletedAt),
    ];
    if (typeof args.automated === 'boolean') {
      conds.push(eq(testCases.automated, args.automated));
    }
    const q = typeof args.query === 'string' ? args.query.trim() : '';
    if (q) {
      const pattern = `%${q}%`;
      const f = or(
        ilike(testCases.title, pattern),
        ilike(sql`${projects.key} || ${testCases.number}`, pattern),
      );
      if (f) conds.push(f);
    }

    const limit = clampLimit(args.limit, 10, 20);
    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          code: sql<string>`${projects.key} || ${testCases.number}`,
          project: projects.name,
          suite: suites.name,
          title: testCases.title,
          priority: testCases.priority,
          status: testCases.status,
          automated: testCases.automated,
          lastResult: testCases.lastResult,
        })
        .from(testCases)
        .innerJoin(projects, eq(projects.id, testCases.projectId))
        .leftJoin(suites, eq(suites.id, testCases.suiteId))
        .where(and(...conds))
        .orderBy(desc(testCases.updatedAt))
        .limit(limit),
      this.db
        .select({ total: sql<number>`count(*)::int` })
        .from(testCases)
        .innerJoin(projects, eq(projects.id, testCases.projectId))
        .where(and(...conds)),
    ]);

    return { total, cases: rows };
  }

  private async getTestCaseDetail(
    workspaceId: string,
    visibleToUserId: string | undefined,
    args: Record<string, unknown>,
  ) {
    const rawCode =
      typeof args.code === 'string' || typeof args.code === 'number'
        ? String(args.code).trim().replace(/^@/, '')
        : '';
    if (!rawCode) return { error: 'Missing required argument: code' };

    const projs = await this.visibleProjects(workspaceId, visibleToUserId);
    if (!projs.length) return { error: 'Test case not found' };
    const numMatch = rawCode.match(/(\d+)$/);
    const num = numMatch ? Number(numMatch[1]) : null;

    const codeCond =
      num !== null
        ? or(
            ilike(sql`${projects.key} || ${testCases.number}`, rawCode),
            eq(testCases.number, num),
          )
        : ilike(sql`${projects.key} || ${testCases.number}`, rawCode);

    const [row] = await this.db
      .select({
        id: testCases.id,
        code: sql<string>`${projects.key} || ${testCases.number}`,
        project: projects.name,
        suite: suites.name,
        title: testCases.title,
        priority: testCases.priority,
        type: testCases.type,
        status: testCases.status,
        automated: testCases.automated,
        lastResult: testCases.lastResult,
        preconditions: testCases.preconditions,
        body: testCases.body,
      })
      .from(testCases)
      .innerJoin(projects, eq(projects.id, testCases.projectId))
      .leftJoin(suites, eq(suites.id, testCases.suiteId))
      .where(
        and(
          inArray(
            testCases.projectId,
            projs.map((p) => p.id),
          ),
          isNull(testCases.deletedAt),
          codeCond,
        ),
      )
      .limit(1);

    if (!row) return { error: `Test case "${rawCode}" not found.` };

    const steps = await this.db
      .select({
        position: testSteps.position,
        action: testSteps.action,
        data: testSteps.data,
        expected: testSteps.expected,
      })
      .from(testSteps)
      .where(eq(testSteps.testCaseId, row.id))
      .orderBy(asc(testSteps.position))
      .limit(30);

    return { ...row, steps };
  }

  private async listRecentRuns(
    workspaceId: string,
    visibleToUserId: string | undefined,
    args: Record<string, unknown>,
  ) {
    const projs = await this.visibleProjects(
      workspaceId,
      visibleToUserId,
      args.project,
    );
    if (!projs.length) return { runs: [] };

    const conds = [
      inArray(
        testRuns.projectId,
        projs.map((p) => p.id),
      ),
    ];
    if (
      typeof args.status === 'string' &&
      ['passed', 'failed', 'running', 'queued', 'cancelled'].includes(
        args.status,
      )
    ) {
      conds.push(
        eq(
          testRuns.status,
          args.status as
            'passed' | 'failed' | 'running' | 'queued' | 'cancelled',
        ),
      );
    }

    const runs = await this.db
      .select({
        number: testRuns.number,
        project: projects.name,
        name: testRuns.name,
        status: testRuns.status,
        environment: testRuns.environment,
        branch: testRuns.branch,
        passed: testRuns.passed,
        failed: testRuns.failed,
        total: testRuns.total,
        createdAt: testRuns.createdAt,
      })
      .from(testRuns)
      .innerJoin(projects, eq(projects.id, testRuns.projectId))
      .where(and(...conds))
      .orderBy(desc(testRuns.createdAt))
      .limit(clampLimit(args.limit, 10, 20));

    return { runs };
  }

  private async getRunDetails(
    workspaceId: string,
    visibleToUserId: string | undefined,
    args: Record<string, unknown>,
  ) {
    const runNumber = Number(args.runNumber);
    if (!Number.isFinite(runNumber)) {
      return { error: 'Missing or invalid argument: runNumber' };
    }
    const projs = await this.visibleProjects(workspaceId, visibleToUserId);
    if (!projs.length) return { error: 'Run not found' };

    const [run] = await this.db
      .select({
        id: testRuns.id,
        number: testRuns.number,
        project: projects.name,
        name: testRuns.name,
        status: testRuns.status,
        environment: testRuns.environment,
        branch: testRuns.branch,
        passed: testRuns.passed,
        failed: testRuns.failed,
        skipped: testRuns.skipped,
        total: testRuns.total,
        createdAt: testRuns.createdAt,
      })
      .from(testRuns)
      .innerJoin(projects, eq(projects.id, testRuns.projectId))
      .where(
        and(
          inArray(
            testRuns.projectId,
            projs.map((p) => p.id),
          ),
          eq(testRuns.number, Math.round(runNumber)),
        ),
      )
      .limit(1);

    if (!run) return { error: `Run #${runNumber} not found.` };

    const failures = await this.db
      .select({
        title: testCases.title,
        status: testResults.status,
        errorMessage: testResults.errorMessage,
      })
      .from(testResults)
      .leftJoin(testCases, eq(testCases.id, testResults.testCaseId))
      .where(
        and(eq(testResults.runId, run.id), eq(testResults.status, 'failed')),
      )
      .limit(15);

    return { run, failedResults: failures };
  }

  private async listFailures(
    workspaceId: string,
    visibleToUserId: string | undefined,
    args: Record<string, unknown>,
  ) {
    const projs = await this.visibleProjects(
      workspaceId,
      visibleToUserId,
      args.project,
    );
    if (!projs.length) return { failures: [] };

    const failures = await this.db
      .select({
        number: failureClusters.number,
        project: projects.name,
        title: failureClusters.title,
        classification: failureClusters.classification,
        status: failureClusters.status,
        occurrences: failureClusters.occurrences,
        errorMessage: failureClusters.errorMessage,
      })
      .from(failureClusters)
      .innerJoin(projects, eq(projects.id, failureClusters.projectId))
      .where(
        inArray(
          failureClusters.projectId,
          projs.map((p) => p.id),
        ),
      )
      .orderBy(desc(failureClusters.lastSeenAt))
      .limit(clampLimit(args.limit, 10, 20));

    return { failures };
  }

  private async listRequirements(
    workspaceId: string,
    visibleToUserId: string | undefined,
    args: Record<string, unknown>,
  ) {
    const projs = await this.visibleProjects(
      workspaceId,
      visibleToUserId,
      args.project,
    );
    if (!projs.length) return { requirements: [] };

    const conds = [
      inArray(
        requirements.projectId,
        projs.map((p) => p.id),
      ),
    ];
    const q = typeof args.query === 'string' ? args.query.trim() : '';
    if (q) conds.push(ilike(requirements.title, `%${q}%`));

    const rows = await this.db
      .select({
        number: requirements.number,
        project: projects.name,
        title: requirements.title,
        status: requirements.status,
        linkedCases: sql<number>`count(distinct ${requirementTestCases.testCaseId})::int`,
      })
      .from(requirements)
      .innerJoin(projects, eq(projects.id, requirements.projectId))
      .leftJoin(
        requirementTestCases,
        eq(requirements.id, requirementTestCases.requirementId),
      )
      .where(and(...conds))
      .groupBy(
        requirements.id,
        requirements.number,
        projects.name,
        requirements.title,
        requirements.status,
      )
      .orderBy(desc(requirements.createdAt))
      .limit(clampLimit(args.limit, 10, 20));

    return { requirements: rows };
  }

  private async listArchivedCases(
    workspaceId: string,
    visibleToUserId: string | undefined,
    args: Record<string, unknown>,
  ) {
    const projs = await this.visibleProjects(
      workspaceId,
      visibleToUserId,
      args.project,
    );
    if (!projs.length) return { total: 0, cases: [] };

    const where = and(
      inArray(
        testCases.projectId,
        projs.map((p) => p.id),
      ),
      isNotNull(testCases.deletedAt),
    );
    const [[{ total }], cases] = await Promise.all([
      this.db
        .select({ total: sql<number>`count(*)::int` })
        .from(testCases)
        .where(where),
      this.db
        .select({
          code: sql<string>`${projects.key} || ${testCases.number}`,
          project: projects.name,
          title: testCases.title,
          deletedAt: testCases.deletedAt,
        })
        .from(testCases)
        .innerJoin(projects, eq(projects.id, testCases.projectId))
        .where(where)
        .orderBy(desc(testCases.deletedAt))
        .limit(clampLimit(args.limit, 10, 20)),
    ]);

    return { total, cases };
  }
}

function gteSqlMonthStart(col: unknown) {
  return sql`${col} >= date_trunc('month', now())`;
}
