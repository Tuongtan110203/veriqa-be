import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNull, not, sql } from 'drizzle-orm';
import { isSetup, testsOnly } from '../../../common/setup-results';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  projectMembers,
  projects,
  testCases,
  testResults,
  testRuns,
} from '../../../db/schema';

const visibleTo = (userId: string) =>
  sql`not exists (select 1 from ${projectMembers} pm where pm.project_id = "projects"."id" and pm.user_id = ${userId} and pm.hidden)`;

@Injectable()
export class AnalyticsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async caseStats(
    workspaceId: string,
    projectId?: string,
    visibleToUserId?: string,
    db: Executor = this.db,
  ) {
    const filters = [
      eq(projects.workspaceId, workspaceId),
      isNull(projects.archivedAt),
      isNull(testCases.deletedAt),
    ];
    if (projectId) filters.push(eq(testCases.projectId, projectId));
    if (visibleToUserId) filters.push(visibleTo(visibleToUserId));

    const [row] = await db
      .select({
        totalCases: sql<number>`count(*)::int`,
        automatedCases: sql<number>`count(*) filter (where ${testCases.automated})::int`,
        // same as the Test Cases header: the last result of each case
        failingCases: sql<number>`count(*) filter (where ${testCases.lastResult} = 'failed')::int`,
        flakyCases: sql<number>`count(*) filter (where ${testCases.lastResult} = 'flaky')::int`,
      })
      .from(testCases)
      .innerJoin(projects, eq(projects.id, testCases.projectId))
      .where(and(...filters));

    return (
      row ?? {
        totalCases: 0,
        automatedCases: 0,
        failingCases: 0,
        flakyCases: 0,
      }
    );
  }

  async runSummary(
    workspaceId: string,
    sinceIso: string,
    projectId?: string,
    visibleToUserId?: string,
    db: Executor = this.db,
  ) {
    const filters = [
      eq(projects.workspaceId, workspaceId),
      isNull(projects.archivedAt),
      gte(testRuns.createdAt, sinceIso),
    ];
    if (projectId) filters.push(eq(testRuns.projectId, projectId));
    if (visibleToUserId) filters.push(visibleTo(visibleToUserId));

    const [row] = await db
      .select({
        totalRuns: sql<number>`count(*)::int`,
        passedRuns: sql<number>`count(*) filter (where ${testRuns.status} = 'passed')::int`,
        failedRuns: sql<number>`count(*) filter (where ${testRuns.status} = 'failed')::int`,
        activeRuns: sql<number>`count(*) filter (where ${testRuns.status} in ('queued', 'running'))::int`,
        passed: sql<number>`coalesce(sum(${testsOnly('passed')}), 0)::int`,
        failed: sql<number>`coalesce(sum(${testsOnly('failed')}), 0)::int`,
        skipped: sql<number>`coalesce(sum(${testsOnly('skipped')}), 0)::int`,
        flaky: sql<number>`coalesce(sum(${testsOnly('flaky')}), 0)::int`,
        blocked: sql<number>`coalesce(sum(${testsOnly('blocked')}), 0)::int`,
        retest: sql<number>`coalesce(sum(${testRuns.retest}), 0)::int`,
        untested: sql<number>`coalesce(sum(${testRuns.untested}), 0)::int`,
        avgDurationMs: sql<number>`coalesce(round(avg(${testRuns.durationMs})), 0)::int`,
      })
      .from(testRuns)
      .innerJoin(projects, eq(projects.id, testRuns.projectId))
      .where(and(...filters));

    return row;
  }

  /** Same window as runSummary, split by run kind (manual vs automated). */
  runSummaryByKind(
    workspaceId: string,
    sinceIso: string,
    projectId?: string,
    visibleToUserId?: string,
    db: Executor = this.db,
  ) {
    const filters = [
      eq(projects.workspaceId, workspaceId),
      isNull(projects.archivedAt),
      gte(testRuns.createdAt, sinceIso),
    ];
    if (projectId) filters.push(eq(testRuns.projectId, projectId));
    if (visibleToUserId) filters.push(visibleTo(visibleToUserId));

    return db
      .select({
        kind: testRuns.kind,
        totalRuns: sql<number>`count(*)::int`,
        passedRuns: sql<number>`count(*) filter (where ${testRuns.status} = 'passed')::int`,
        failedRuns: sql<number>`count(*) filter (where ${testRuns.status} = 'failed')::int`,
        passed: sql<number>`coalesce(sum(${testsOnly('passed')}), 0)::int`,
        failed: sql<number>`coalesce(sum(${testsOnly('failed')}), 0)::int`,
        skipped: sql<number>`coalesce(sum(${testsOnly('skipped')}), 0)::int`,
        flaky: sql<number>`coalesce(sum(${testsOnly('flaky')}), 0)::int`,
        blocked: sql<number>`coalesce(sum(${testsOnly('blocked')}), 0)::int`,
        retest: sql<number>`coalesce(sum(${testRuns.retest}), 0)::int`,
        avgDurationMs: sql<number>`coalesce(round(avg(${testRuns.durationMs})), 0)::int`,
      })
      .from(testRuns)
      .innerJoin(projects, eq(projects.id, testRuns.projectId))
      .where(and(...filters))
      .groupBy(testRuns.kind);
  }

  liveRuns(
    workspaceId: string,
    projectId?: string,
    limit = 5,
    visibleToUserId?: string,
    db: Executor = this.db,
  ) {
    const filters = [
      eq(projects.workspaceId, workspaceId),
      isNull(projects.archivedAt),
      inArray(testRuns.status, ['queued', 'running']),
    ];
    if (projectId) filters.push(eq(testRuns.projectId, projectId));
    if (visibleToUserId) filters.push(visibleTo(visibleToUserId));

    return db
      .select({
        id: testRuns.id,
        projectId: testRuns.projectId,
        projectKey: projects.key,
        projectName: projects.name,
        number: testRuns.number,
        kind: testRuns.kind,
        name: testRuns.name,
        status: testRuns.status,
        environment: testRuns.environment,
        build: testRuns.build,
        branch: testRuns.branch,
        commitSha: testRuns.commitSha,
        total: testRuns.total,
        passed: testRuns.passed,
        failed: testRuns.failed,
        progress: testRuns.progress,
        startedAt: testRuns.startedAt,
        createdAt: testRuns.createdAt,
      })
      .from(testRuns)
      .innerJoin(projects, eq(projects.id, testRuns.projectId))
      .where(and(...filters))
      .orderBy(desc(testRuns.createdAt))
      .limit(limit);
  }

  recentRuns(
    workspaceId: string,
    projectId?: string,
    limit = 10,
    visibleToUserId?: string,
    db: Executor = this.db,
  ) {
    const filters = [
      eq(projects.workspaceId, workspaceId),
      isNull(projects.archivedAt),
    ];
    if (projectId) filters.push(eq(testRuns.projectId, projectId));
    if (visibleToUserId) filters.push(visibleTo(visibleToUserId));

    return db
      .select({
        id: testRuns.id,
        projectId: testRuns.projectId,
        projectKey: projects.key,
        projectName: projects.name,
        number: testRuns.number,
        kind: testRuns.kind,
        name: testRuns.name,
        status: testRuns.status,
        trigger: testRuns.trigger,
        environment: testRuns.environment,
        build: testRuns.build,
        branch: testRuns.branch,
        commitSha: testRuns.commitSha,
        browsers: testRuns.browsers,
        total: testRuns.total,
        passed: testRuns.passed,
        failed: testRuns.failed,
        skipped: testRuns.skipped,
        flaky: testRuns.flaky,
        blocked: testRuns.blocked,
        retest: testRuns.retest,
        untested: testRuns.untested,
        progress: testRuns.progress,
        durationMs: testRuns.durationMs,
        startedAt: testRuns.startedAt,
        finishedAt: testRuns.finishedAt,
        createdAt: testRuns.createdAt,
      })
      .from(testRuns)
      .innerJoin(projects, eq(projects.id, testRuns.projectId))
      .where(and(...filters))
      .orderBy(desc(testRuns.createdAt))
      .limit(limit);
  }

  dailyTrends(
    workspaceId: string,
    sinceIso: string,
    projectId?: string,
    visibleToUserId?: string,
    db: Executor = this.db,
  ) {
    const filters = [
      eq(projects.workspaceId, workspaceId),
      isNull(projects.archivedAt),
      gte(testRuns.createdAt, sinceIso),
    ];
    if (projectId) filters.push(eq(testRuns.projectId, projectId));
    if (visibleToUserId) filters.push(visibleTo(visibleToUserId));

    const dayExpr = sql<string>`to_char(${testRuns.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;

    return db
      .select({
        date: dayExpr,
        runs: sql<number>`count(*)::int`,
        passed: sql<number>`coalesce(sum(${testsOnly('passed')}), 0)::int`,
        failed: sql<number>`coalesce(sum(${testsOnly('failed')}), 0)::int`,
        skipped: sql<number>`coalesce(sum(${testsOnly('skipped')}), 0)::int`,
        flaky: sql<number>`coalesce(sum(${testsOnly('flaky')}), 0)::int`,
        blocked: sql<number>`coalesce(sum(${testsOnly('blocked')}), 0)::int`,
        avgDurationMs: sql<number>`coalesce(round(avg(${testRuns.durationMs})), 0)::int`,
      })
      .from(testRuns)
      .innerJoin(projects, eq(projects.id, testRuns.projectId))
      .where(and(...filters))
      .groupBy(dayExpr)
      .orderBy(dayExpr);
  }

  /** Runs and results per day, split by run kind (manual vs automated). */
  dailyTrendsByKind(
    workspaceId: string,
    sinceIso: string,
    projectId?: string,
    visibleToUserId?: string,
    db: Executor = this.db,
  ) {
    const filters = [
      eq(projects.workspaceId, workspaceId),
      isNull(projects.archivedAt),
      gte(testRuns.createdAt, sinceIso),
    ];
    if (projectId) filters.push(eq(testRuns.projectId, projectId));
    if (visibleToUserId) filters.push(visibleTo(visibleToUserId));

    const dayExpr = sql<string>`to_char(${testRuns.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;

    return db
      .select({
        date: dayExpr,
        kind: testRuns.kind,
        runs: sql<number>`count(*)::int`,
        passed: sql<number>`coalesce(sum(${testsOnly('passed')}), 0)::int`,
        failed: sql<number>`coalesce(sum(${testsOnly('failed')}), 0)::int`,
        skipped: sql<number>`coalesce(sum(${testsOnly('skipped')}), 0)::int`,
        flaky: sql<number>`coalesce(sum(${testsOnly('flaky')}), 0)::int`,
        blocked: sql<number>`coalesce(sum(${testsOnly('blocked')}), 0)::int`,
      })
      .from(testRuns)
      .innerJoin(projects, eq(projects.id, testRuns.projectId))
      .where(and(...filters))
      .groupBy(dayExpr, testRuns.kind)
      .orderBy(dayExpr);
  }

  /** Tests that came out flaky in the window, most flaky first. */
  topFlaky(
    workspaceId: string,
    sinceIso: string,
    projectId?: string,
    visibleToUserId?: string,
    limit = 10,
    db: Executor = this.db,
  ) {
    const filters = [
      eq(projects.workspaceId, workspaceId),
      isNull(projects.archivedAt),
      gte(testResults.executedAt, sinceIso),
      not(isSetup),
    ];
    if (projectId) filters.push(eq(testResults.projectId, projectId));
    if (visibleToUserId) filters.push(visibleTo(visibleToUserId));

    const flakyCount = sql`count(*) filter (where ${testResults.status} = 'flaky')`;
    return db
      .select({
        title: testResults.title,
        caseCode: testResults.caseCode,
        projectKey: projects.key,
        projectName: projects.name,
        executed: sql<number>`count(*) filter (where ${testResults.status} <> 'not_run')::int`,
        flaky: sql<number>`${flakyCount}::int`,
      })
      .from(testResults)
      .innerJoin(projects, eq(projects.id, testResults.projectId))
      .where(and(...filters))
      .groupBy(
        testResults.title,
        testResults.caseCode,
        projects.key,
        projects.name,
      )
      .having(sql`${flakyCount} > 0`)
      .orderBy(desc(sql`${flakyCount}`), testResults.title)
      .limit(limit);
  }

  projectBreakdown(
    workspaceId: string,
    sinceIso: string,
    projectId?: string,
    visibleToUserId?: string,
    db: Executor = this.db,
  ) {
    const filters = [
      eq(projects.workspaceId, workspaceId),
      isNull(projects.archivedAt),
    ];
    if (projectId) filters.push(eq(projects.id, projectId));
    if (visibleToUserId) filters.push(visibleTo(visibleToUserId));

    return db
      .select({
        id: projects.id,
        key: projects.key,
        name: projects.name,
        color: projects.color,
        testCases: sql<number>`(select count(*)::int from ${testCases} c where c.project_id = "projects"."id" and c.deleted_at is null)`,
        automated: sql<number>`(select count(*)::int from ${testCases} c where c.project_id = "projects"."id" and c.deleted_at is null and c.automated)`,
        runs: sql<number>`(select count(*)::int from ${testRuns} r where r.project_id = "projects"."id" and r.created_at >= ${sinceIso})`,
        passed: sql<number>`coalesce((select sum(${testsOnly('passed', 'r')}) from ${testRuns} r where r.project_id = "projects"."id" and r.created_at >= ${sinceIso}), 0)::int`,
        failed: sql<number>`coalesce((select sum(${testsOnly('failed', 'r')}) from ${testRuns} r where r.project_id = "projects"."id" and r.created_at >= ${sinceIso}), 0)::int`,
        flaky: sql<number>`coalesce((select sum(${testsOnly('flaky', 'r')}) from ${testRuns} r where r.project_id = "projects"."id" and r.created_at >= ${sinceIso}), 0)::int`,
        blocked: sql<number>`coalesce((select sum(${testsOnly('blocked', 'r')}) from ${testRuns} r where r.project_id = "projects"."id" and r.created_at >= ${sinceIso}), 0)::int`,
        avgDurationMs: sql<number>`coalesce((select round(avg(r.duration_ms)) from ${testRuns} r where r.project_id = "projects"."id" and r.created_at >= ${sinceIso}), 0)::int`,
      })
      .from(projects)
      .where(and(...filters))
      .orderBy(projects.name);
  }
}
