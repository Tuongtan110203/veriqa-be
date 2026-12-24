import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import { type Database, InjectDb } from '../../../db/database.module';
import {
  bugs,
  issueIntegrations,
  projectEnvironments,
  sharedSteps,
  testPlans,
  testResults,
  testRuns,
} from '../../../db/schema';
import type {
  CreateEnvironmentDto,
  CreateSharedStepDto,
  CreateTestPlanDto,
  IssueProvider,
  ListProjectQaQueryDto,
  UpdateEnvironmentDto,
  UpdateSharedStepDto,
  UpdateTestPlanDto,
  UpsertIssueIntegrationDto,
} from '../dto/project-qa.dto';

@Injectable()
export class ProjectQaRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  /* ── Test Plans & Milestones ── */

  async listPlans(projectId: string, query: ListProjectQaQueryDto = {}) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const filters = [eq(testPlans.projectId, projectId)];
    if (query.status) {
      filters.push(eq(testPlans.status, query.status));
    }
    if (query.q) {
      const pattern = `%${query.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      filters.push(
        or(
          ilike(testPlans.name, pattern),
          ilike(testPlans.targetVersion, pattern),
          ilike(testPlans.description, pattern),
        )!,
      );
    }

    const where = and(...filters);
    const orderExpr =
      query.sort === 'name'
        ? asc(testPlans.name)
        : query.sort === 'due_date'
          ? asc(testPlans.dueDate)
          : desc(testPlans.updatedAt);

    const hasReadinessFilter = Boolean(query.readiness);
    const [plans, [{ total: sqlTotal }]] = await Promise.all([
      hasReadinessFilter
        ? this.db
            .select()
            .from(testPlans)
            .where(where)
            .orderBy(orderExpr, desc(testPlans.createdAt))
        : this.db
            .select()
            .from(testPlans)
            .where(where)
            .orderBy(orderExpr, desc(testPlans.createdAt))
            .limit(pageSize)
            .offset((page - 1) * pageSize),
      this.db
        .select({ total: sql<number>`count(*)::int` })
        .from(testPlans)
        .where(where),
    ]);

    if (!plans.length) return { items: [], total: 0, page, pageSize };

    const planIds = plans.map((p) => p.id);
    const runs = await this.db
      .select({
        id: testRuns.id,
        testPlanId: testRuns.testPlanId,
        number: testRuns.number,
        name: testRuns.name,
        status: testRuns.status,
        total: testRuns.total,
        passed: testRuns.passed,
        failed: testRuns.failed,
        skipped: testRuns.skipped,
        flaky: testRuns.flaky,
        blocked: testRuns.blocked,
        environment: testRuns.environment,
        createdAt: testRuns.createdAt,
      })
      .from(testRuns)
      .where(
        and(
          eq(testRuns.projectId, projectId),
          inArray(testRuns.testPlanId, planIds),
        ),
      )
      .orderBy(desc(testRuns.createdAt));

    // A plan's blocker bugs: open critical/high bugs reported from one of its runs, or on a test
    // case one of its runs tested — not every blocker of the project.
    const blockerRows = await this.db
      .select({
        testPlanId: testRuns.testPlanId,
        n: sql<number>`count(distinct ${bugs.id})::int`,
      })
      .from(bugs)
      .innerJoin(
        testRuns,
        and(
          inArray(testRuns.testPlanId, planIds),
          or(
            eq(bugs.runId, testRuns.id),
            sql`exists (select 1 from ${testResults} tr where tr.run_id = ${testRuns.id} and tr.test_case_id = ${bugs.testCaseId})`,
          ),
        ),
      )
      .where(
        and(
          eq(bugs.projectId, projectId),
          inArray(bugs.severity, ['critical', 'high']),
          inArray(bugs.status, ['open', 'in_progress']),
        ),
      )
      .groupBy(testRuns.testPlanId);
    const blockersOf = new Map(blockerRows.map((r) => [r.testPlanId, r.n]));

    const mapped = plans.map((plan) => {
      const linked = runs.filter((r) => r.testPlanId === plan.id);
      const blockerBugs = blockersOf.get(plan.id) ?? 0;
      const totalRuns = linked.reduce((s, r) => s + r.total, 0);
      const passed = linked.reduce((s, r) => s + r.passed, 0);
      const failed = linked.reduce((s, r) => s + r.failed, 0);
      const skipped = linked.reduce((s, r) => s + r.skipped, 0);
      // passed over executed (passed, failed, flaky, blocked) — skipped and untested are not executed
      const executed = linked.reduce(
        (s, r) => s + r.passed + r.failed + r.flaky + r.blocked,
        0,
      );
      const passRate =
        executed > 0 ? Math.round((passed / executed) * 100) : null;
      const readiness =
        failed > 0 || blockerBugs > 0
          ? failed > 2 || blockerBugs > 0
            ? 'blocked'
            : 'at_risk'
          : totalRuns > 0
            ? 'ready'
            : 'at_risk';

      return {
        ...plan,
        runs: linked,
        stats: {
          runCount: linked.length,
          total: totalRuns,
          passed,
          failed,
          skipped,
          passRate,
          blockerBugs,
          readiness,
        },
      };
    });

    if (hasReadinessFilter) {
      const filtered = mapped.filter(
        (item) => item.stats.readiness === query.readiness,
      );
      return {
        items: filtered.slice((page - 1) * pageSize, page * pageSize),
        total: filtered.length,
        page,
        pageSize,
      };
    }

    return {
      items: mapped,
      total: sqlTotal,
      page,
      pageSize,
    };
  }

  async createPlan(projectId: string, userId: string, dto: CreateTestPlanDto) {
    const [row] = await this.db
      .insert(testPlans)
      .values({
        projectId,
        createdBy: userId,
        name: dto.name,
        description: dto.description ?? '',
        targetVersion: dto.targetVersion ?? null,
        dueDate: dto.dueDate || null,
        status: dto.status ?? 'active',
      })
      .returning();
    return row;
  }

  async updatePlan(projectId: string, planId: string, dto: UpdateTestPlanDto) {
    const [row] = await this.db
      .update(testPlans)
      .set({
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description }
          : {}),
        ...(dto.targetVersion !== undefined
          ? { targetVersion: dto.targetVersion || null }
          : {}),
        ...(dto.dueDate !== undefined ? { dueDate: dto.dueDate || null } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        updatedAt: new Date().toISOString(),
      })
      .where(and(eq(testPlans.projectId, projectId), eq(testPlans.id, planId)))
      .returning();
    return row ?? null;
  }

  async deletePlan(projectId: string, planId: string) {
    const [row] = await this.db
      .delete(testPlans)
      .where(and(eq(testPlans.projectId, projectId), eq(testPlans.id, planId)))
      .returning();
    return row ?? null;
  }

  async attachRunsToPlan(projectId: string, planId: string, runIds: string[]) {
    await this.db
      .update(testRuns)
      .set({ testPlanId: planId })
      .where(
        and(eq(testRuns.projectId, projectId), inArray(testRuns.id, runIds)),
      );
    return { attached: runIds.length };
  }

  async detachRunFromPlan(projectId: string, planId: string, runId: string) {
    await this.db
      .update(testRuns)
      .set({ testPlanId: null })
      .where(
        and(
          eq(testRuns.projectId, projectId),
          eq(testRuns.testPlanId, planId),
          eq(testRuns.id, runId),
        ),
      );
    return { detached: true };
  }

  /* ── Shared Steps ── */

  async listSharedSteps(projectId: string, query: ListProjectQaQueryDto = {}) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const filters = [eq(sharedSteps.projectId, projectId)];
    if (query.q) {
      const pattern = `%${query.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      filters.push(
        or(
          ilike(sharedSteps.title, pattern),
          sql`${sharedSteps.steps}::text ILIKE ${pattern}`,
        )!,
      );
    }

    const where = and(...filters);
    const orderExpr =
      query.sort === 'name'
        ? asc(sharedSteps.title)
        : query.sort === 'steps'
          ? desc(sql`jsonb_array_length(${sharedSteps.steps})`)
          : desc(sharedSteps.updatedAt);

    const [items, [{ total }]] = await Promise.all([
      this.db
        .select()
        .from(sharedSteps)
        .where(where)
        .orderBy(orderExpr, desc(sharedSteps.createdAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db
        .select({ total: sql<number>`count(*)::int` })
        .from(sharedSteps)
        .where(where),
    ]);

    return { items, total, page, pageSize };
  }

  async createSharedStep(
    projectId: string,
    userId: string,
    dto: CreateSharedStepDto,
  ) {
    const [row] = await this.db
      .insert(sharedSteps)
      .values({
        projectId,
        createdBy: userId,
        title: dto.title,
        steps: dto.steps,
      })
      .returning();
    return row;
  }

  async updateSharedStep(
    projectId: string,
    stepId: string,
    dto: UpdateSharedStepDto,
  ) {
    const [row] = await this.db
      .update(sharedSteps)
      .set({
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.steps !== undefined ? { steps: dto.steps } : {}),
        updatedAt: new Date().toISOString(),
      })
      .where(
        and(eq(sharedSteps.projectId, projectId), eq(sharedSteps.id, stepId)),
      )
      .returning();
    return row ?? null;
  }

  async deleteSharedStep(projectId: string, stepId: string) {
    const [row] = await this.db
      .delete(sharedSteps)
      .where(
        and(eq(sharedSteps.projectId, projectId), eq(sharedSteps.id, stepId)),
      )
      .returning();
    return row ?? null;
  }

  /* ── Project Environments ── */

  listEnvironments(projectId: string) {
    return this.db
      .select()
      .from(projectEnvironments)
      .where(eq(projectEnvironments.projectId, projectId))
      .orderBy(asc(projectEnvironments.createdAt));
  }

  async createEnvironment(projectId: string, dto: CreateEnvironmentDto) {
    const [row] = await this.db
      .insert(projectEnvironments)
      .values({
        projectId,
        name: dto.name,
        environment: dto.environment ?? 'staging',
        browser: dto.browser ?? 'chromium',
        os: dto.os ?? 'linux',
        baseUrl: dto.baseUrl || null,
        variables: dto.variables ?? {},
      })
      .returning();
    return row;
  }

  async updateEnvironment(
    projectId: string,
    envId: string,
    dto: UpdateEnvironmentDto,
  ) {
    const [row] = await this.db
      .update(projectEnvironments)
      .set({
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.environment !== undefined
          ? { environment: dto.environment }
          : {}),
        ...(dto.browser !== undefined ? { browser: dto.browser } : {}),
        ...(dto.os !== undefined ? { os: dto.os } : {}),
        ...(dto.baseUrl !== undefined ? { baseUrl: dto.baseUrl || null } : {}),
        ...(dto.variables !== undefined ? { variables: dto.variables } : {}),
        updatedAt: new Date().toISOString(),
      })
      .where(
        and(
          eq(projectEnvironments.projectId, projectId),
          eq(projectEnvironments.id, envId),
        ),
      )
      .returning();
    return row ?? null;
  }

  async deleteEnvironment(projectId: string, envId: string) {
    const [row] = await this.db
      .delete(projectEnvironments)
      .where(
        and(
          eq(projectEnvironments.projectId, projectId),
          eq(projectEnvironments.id, envId),
        ),
      )
      .returning();
    return row ?? null;
  }

  /* ── Issue Integrations (Jira / Linear) ── */

  async listIssueIntegrations(projectId: string) {
    const rows = await this.db
      .select()
      .from(issueIntegrations)
      .where(eq(issueIntegrations.projectId, projectId));
    return rows.map((r) => ({
      id: r.id,
      projectId: r.projectId,
      provider: r.provider as IssueProvider,
      baseUrl: r.baseUrl,
      projectKey: r.projectKey,
      email: r.email,
      enabled: r.enabled,
      hasToken: Boolean(r.apiToken),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));
  }

  /** Tokens saved before they were encrypted. */
  plainIssueTokens() {
    return this.db
      .select({
        id: issueIntegrations.id,
        apiToken: issueIntegrations.apiToken,
      })
      .from(issueIntegrations)
      .where(
        and(
          ne(issueIntegrations.apiToken, ''),
          sql`${issueIntegrations.apiToken} not like 'enc:%'`,
        ),
      );
  }

  /** Only if it still holds `was` (two servers booting at once must not encrypt twice). */
  async setIssueToken(id: string, sealed: string, was: string) {
    await this.db
      .update(issueIntegrations)
      .set({ apiToken: sealed })
      .where(
        and(eq(issueIntegrations.id, id), eq(issueIntegrations.apiToken, was)),
      );
  }

  async findIssueIntegration(projectId: string, provider: IssueProvider) {
    const [row] = await this.db
      .select()
      .from(issueIntegrations)
      .where(
        and(
          eq(issueIntegrations.projectId, projectId),
          eq(issueIntegrations.provider, provider),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async upsertIssueIntegration(
    projectId: string,
    dto: UpsertIssueIntegrationDto,
  ) {
    const existing = await this.findIssueIntegration(projectId, dto.provider);
    if (existing) {
      const [updated] = await this.db
        .update(issueIntegrations)
        .set({
          baseUrl: dto.baseUrl ?? existing.baseUrl,
          projectKey: dto.projectKey,
          email: dto.email ?? existing.email,
          apiToken: dto.apiToken ? dto.apiToken : existing.apiToken,
          enabled: dto.enabled ?? existing.enabled,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(issueIntegrations.id, existing.id))
        .returning();
      return {
        ...updated,
        hasToken: Boolean(updated.apiToken),
        apiToken: undefined,
      };
    }
    const [created] = await this.db
      .insert(issueIntegrations)
      .values({
        projectId,
        provider: dto.provider,
        baseUrl: dto.baseUrl ?? '',
        projectKey: dto.projectKey,
        email: dto.email ?? '',
        apiToken: dto.apiToken ?? '',
        enabled: dto.enabled ?? true,
      })
      .returning();
    return {
      ...created,
      hasToken: Boolean(created.apiToken),
      apiToken: undefined,
    };
  }

  async deleteIssueIntegration(projectId: string, provider: IssueProvider) {
    const [deleted] = await this.db
      .delete(issueIntegrations)
      .where(
        and(
          eq(issueIntegrations.projectId, projectId),
          eq(issueIntegrations.provider, provider),
        ),
      )
      .returning();
    return deleted ?? null;
  }

  async findBugForIssue(projectId: string, bugId: string) {
    const [row] = await this.db
      .select()
      .from(bugs)
      .where(and(eq(bugs.projectId, projectId), eq(bugs.id, bugId)))
      .limit(1);
    return row ?? null;
  }

  async attachBugExternalIssue(
    bugId: string,
    data: {
      externalProvider: string;
      externalIssueKey: string;
      externalIssueUrl: string;
      externalStatus: string;
    },
  ) {
    const [updated] = await this.db
      .update(bugs)
      .set({
        ...data,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(bugs.id, bugId))
      .returning();
    return updated;
  }
}
