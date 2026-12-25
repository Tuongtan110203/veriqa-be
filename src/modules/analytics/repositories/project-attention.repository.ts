import { Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  sql,
} from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  acceptanceCriteria,
  bugs,
  criterionTestCases,
  projects,
  requirements,
  testCases,
  testResults,
  testRuns,
} from '../../../db/schema';

/** Bugs nobody has finished with yet. */
const OPEN_BUG = ['open', 'in_progress'] as const;
/** Results counted as executed (the same set as the pass rate). */
const EXECUTED = ['passed', 'failed', 'flaky', 'blocked'] as const;

/** Read-only queries behind the project Overview's "what needs attention" panels. */
@Injectable()
export class ProjectAttentionRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  /** Open bugs by severity, and the newest few. */
  async openBugs(projectId: string, limit: number, db: Executor = this.db) {
    const open = and(
      eq(bugs.projectId, projectId),
      inArray(bugs.status, [...OPEN_BUG]),
    );
    const [counts, latest] = await Promise.all([
      db
        .select({ severity: bugs.severity, n: sql<number>`count(*)::int` })
        .from(bugs)
        .where(open)
        .groupBy(bugs.severity),
      db
        .select({
          id: bugs.id,
          code: sql<string>`'BUG-' || ${bugs.number}`,
          title: bugs.title,
          severity: bugs.severity,
          status: bugs.status,
          createdAt: bugs.createdAt,
        })
        .from(bugs)
        .where(open)
        .orderBy(desc(bugs.createdAt))
        .limit(limit),
    ]);
    return { counts, latest };
  }

  /** Tests waiting for this person in runs that are still open. */
  async myTests(
    projectId: string,
    userId: string,
    limit: number,
    db: Executor = this.db,
  ) {
    const where = and(
      eq(testResults.projectId, projectId),
      eq(testResults.assigneeId, userId),
      inArray(testResults.status, ['not_run', 'retest']),
      inArray(testRuns.status, ['queued', 'running']),
    );
    const [[{ n }], items] = await Promise.all([
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(testResults)
        .innerJoin(testRuns, eq(testRuns.id, testResults.runId))
        .where(where),
      db
        .select({
          resultId: testResults.id,
          runId: testRuns.id,
          runNumber: testRuns.number,
          runName: testRuns.name,
          title: testResults.title,
          caseCode: testResults.caseCode,
          status: testResults.status,
        })
        .from(testResults)
        .innerJoin(testRuns, eq(testRuns.id, testResults.runId))
        .where(where)
        .orderBy(desc(testRuns.createdAt), testResults.id)
        .limit(limit),
    ]);
    return { total: n, items };
  }

  /** Bugs this person fixes (developer) and bugs waiting for them to verify (QA, resolved). */
  async myBugs(projectId: string, userId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        toFix: sql<number>`count(*) filter (where ${bugs.assigneeId} = ${userId} and ${bugs.status} in ('open', 'in_progress'))::int`,
        toVerify: sql<number>`count(*) filter (where ${bugs.qaAssigneeId} = ${userId} and ${bugs.status} = 'resolved')::int`,
      })
      .from(bugs)
      .where(eq(bugs.projectId, projectId));
    return row ?? { toFix: 0, toVerify: 0 };
  }

  /** Live test cases that failed most often in the window (failed results over executed ones). */
  async topFailing(
    projectId: string,
    days: number,
    limit: number,
    db: Executor = this.db,
  ) {
    const since = sql`now() - make_interval(days => ${days}::int)`;
    const failures = sql<number>`count(*) filter (where ${testResults.status} = 'failed')::int`;
    return db
      .select({
        testCaseId: testCases.id,
        code: sql<string>`${projects.key} || ${testCases.number}`,
        title: testCases.title,
        failures,
        executed: sql<number>`count(*)::int`,
        lastResult: testCases.lastResult,
        lastFailedAt: sql<string>`max(${testResults.createdAt}) filter (where ${testResults.status} = 'failed')`,
      })
      .from(testResults)
      .innerJoin(testCases, eq(testCases.id, testResults.testCaseId))
      .innerJoin(projects, eq(projects.id, testCases.projectId))
      .where(
        and(
          eq(testResults.projectId, projectId),
          isNotNull(testResults.testCaseId),
          isNull(testCases.deletedAt),
          inArray(testResults.status, [...EXECUTED]),
          eq(testResults.quarantined, false),
          gte(testResults.createdAt, since),
        ),
      )
      .groupBy(testCases.id, projects.key)
      .having(sql`${failures} > 0`)
      .orderBy(desc(failures), desc(sql`max(${testResults.createdAt})`))
      .limit(limit);
  }

  /**
   * Acceptance criteria with at least one live linked test case, over all criteria of the
   * project (as on the Requirements page).
   */
  async coverage(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        requirements: sql<number>`count(distinct ${requirements.id})::int`,
        criteria: sql<number>`count(${acceptanceCriteria.id})::int`,
        covered: sql<number>`count(${acceptanceCriteria.id}) filter (where exists (
          select 1 from ${criterionTestCases} ctc
          join ${testCases} tc on tc.id = ctc.test_case_id and tc.deleted_at is null
          where ctc.criterion_id = ${acceptanceCriteria.id}))::int`,
      })
      .from(requirements)
      .leftJoin(
        acceptanceCriteria,
        eq(acceptanceCriteria.requirementId, requirements.id),
      )
      .where(eq(requirements.projectId, projectId));
    return row ?? { requirements: 0, criteria: 0, covered: 0 };
  }
}
