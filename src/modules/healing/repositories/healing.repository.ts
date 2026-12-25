import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  healCandidates,
  healEvents,
  healingPolicies,
  pullRequests,
  resultAttachments,
  resultSteps,
  scripts,
  testResults,
  testRuns,
  workspaceMembers,
  projects,
} from '../../../db/schema';
import { effectiveRole } from '../../projects/effective-role';

const e = healEvents;
const failedSteps = sql<
  string | null
>`(select string_agg(s.actual, E'\\n' order by s.position) from ${resultSteps} s where s.result_id = "test_results"."id" and s.status = 'failed')`;

export type HealStatus = (typeof healEvents.$inferSelect)['status'];

@Injectable()
export class HealingRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  // ── policy ──
  async policy(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(healingPolicies)
      .where(eq(healingPolicies.projectId, projectId));
    return row;
  }

  async savePolicy(
    projectId: string,
    values: Partial<typeof healingPolicies.$inferInsert>,
    db: Executor = this.db,
  ) {
    await db
      .insert(healingPolicies)
      .values({ projectId, ...values })
      .onConflictDoUpdate({ target: healingPolicies.projectId, set: values });
  }

  /** Who an automatic scan acts for: the person who switched it on, with their role today. */
  async autoScanOwner(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        workspaceId: workspaceMembers.workspaceId,
        userId: workspaceMembers.userId,
        role: effectiveRole,
      })
      .from(healingPolicies)
      .innerJoin(projects, eq(projects.id, healingPolicies.projectId))
      .innerJoin(
        workspaceMembers,
        and(
          eq(workspaceMembers.workspaceId, projects.workspaceId),
          eq(workspaceMembers.userId, healingPolicies.updatedBy),
        ),
      )
      .where(
        and(
          eq(healingPolicies.projectId, projectId),
          eq(healingPolicies.autoScan, true),
        ),
      );
    return row;
  }

  /** The CI run that checks a proposed fix. */
  async verification(runId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        runId: testRuns.id,
        status: testRuns.status,
        passed: testRuns.passed,
        failed: testRuns.failed,
      })
      .from(testRuns)
      .where(eq(testRuns.id, runId));
    return row;
  }

  // ── events ──
  async list(
    projectId: string,
    status: HealStatus[] | undefined,
    page: { page: number; pageSize: number },
    db: Executor = this.db,
  ) {
    return db
      .select({
        id: e.id,
        status: e.status,
        filePath: e.filePath,
        line: e.line,
        brokenLocator: e.brokenLocator,
        cause: e.cause,
        createdAt: e.createdAt,
        failedAt: testResults.createdAt,
        testTitle: testResults.title,
        caseCode: sql<
          string | null
        >`(select p.key || tc.number from test_cases tc join projects p on p.id = tc.project_id where tc.id = ${e.testCaseId})`,
        runId: testResults.runId,
        resultId: e.resultId,
        topLocator: sql<
          string | null
        >`(select c.locator from heal_candidates c where c.heal_event_id = ${e.id} order by c.rank limit 1)`,
        topConfidence: sql<
          number | null
        >`(select c.confidence from heal_candidates c where c.heal_event_id = ${e.id} order by c.rank limit 1)`,
        pullNumber: pullRequests.number,
        pullUrl: pullRequests.url,
      })
      .from(e)
      .innerJoin(testResults, eq(testResults.id, e.resultId))
      .leftJoin(pullRequests, eq(pullRequests.id, e.pullRequestId))
      .where(
        and(
          eq(e.projectId, projectId),
          status?.length ? inArray(e.status, status) : undefined,
        ),
      )
      .orderBy(desc(testResults.createdAt), desc(e.id))
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize);
  }

  async counts(projectId: string, db: Executor = this.db) {
    const rows = await db
      .select({ status: e.status, n: sql<number>`count(*)::int` })
      .from(e)
      .where(eq(e.projectId, projectId))
      .groupBy(e.status);
    return Object.fromEntries(rows.map((r) => [r.status, r.n])) as Partial<
      Record<HealStatus, number>
    >;
  }

  async find(projectId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        event: e,
        testTitle: testResults.title,
        browser: testResults.browser,
        errorMessage: testResults.errorMessage,
        runId: testResults.runId,
        caseCode: sql<
          string | null
        >`(select p.key || tc.number from test_cases tc join projects p on p.id = tc.project_id where tc.id = ${e.testCaseId})`,
        pullNumber: pullRequests.number,
        pullUrl: pullRequests.url,
        pullState: pullRequests.state,
        pullBranch: pullRequests.branch,
      })
      .from(e)
      .innerJoin(testResults, eq(testResults.id, e.resultId))
      .leftJoin(pullRequests, eq(pullRequests.id, e.pullRequestId))
      .where(and(eq(e.id, id), eq(e.projectId, projectId)));
    return row;
  }

  async insert(values: typeof healEvents.$inferInsert, db: Executor = this.db) {
    const [row] = await db.insert(e).values(values).returning({ id: e.id });
    return row.id;
  }

  async update(
    id: string,
    values: Partial<typeof healEvents.$inferInsert>,
    db: Executor = this.db,
  ) {
    await db.update(e).set(values).where(eq(e.id, id));
  }

  // ── candidates ──
  candidates(eventId: string, db: Executor = this.db) {
    return db
      .select()
      .from(healCandidates)
      .where(eq(healCandidates.healEventId, eventId))
      .orderBy(asc(healCandidates.rank));
  }

  async replaceCandidates(
    eventId: string,
    rows: Omit<typeof healCandidates.$inferInsert, 'healEventId'>[],
    db: Executor = this.db,
  ) {
    await db
      .update(e)
      .set({ chosenCandidateId: null })
      .where(eq(e.id, eventId));
    await db
      .delete(healCandidates)
      .where(eq(healCandidates.healEventId, eventId));
    if (rows.length)
      await db
        .insert(healCandidates)
        .values(rows.map((r) => ({ ...r, healEventId: eventId })));
  }

  // ── failures ──
  /**
   * The tests that fail now, of those that lost a locator lately: the newest CI result per browser and branch, if it
   * failed and the test has not passed on the default branch since.
   */
  async failingTests(
    projectId: string,
    since: string,
    defaultBranch: string | null,
    limit: number,
    db: Executor = this.db,
  ) {
    const res = await db.execute<{
      id: string;
      title: string;
      suiteName: string | null;
      testCaseId: string | null;
      filePath: string;
      errorMessage: string;
      failedSteps: string | null;
      stackTrace: string | null;
    }>(sql`
      with lost as (
        select distinct r.file_path, r.title
        from test_results r
        join test_runs run on run.id = r.run_id
        where run.project_id = ${projectId} and run.kind = 'automated' and r.status = 'failed'
          and r.created_at >= ${since} and r.file_path is not null
          and r.error_message like any (array['%waiting for%', '%Locator:%', '%Test timeout of%'])
      ), latest as (
        select distinct on (r.file_path, r.suite_name, r.title, r.browser, run.branch)
          r.id, r.file_path, r.suite_name, r.title, r.browser, run.branch, r.status, r.created_at
        from lost
        join test_results r on r.file_path = lost.file_path and r.title = lost.title
        join test_runs run on run.id = r.run_id
        where run.project_id = ${projectId} and run.kind = 'automated'
          and r.created_at >= ${since} and r.status in ('passed', 'failed', 'flaky')
        order by r.file_path, r.suite_name, r.title, r.browser, run.branch, r.created_at desc, r.retries desc
      )
      select r.id, r.title, r.suite_name as "suiteName", r.test_case_id as "testCaseId",
        r.file_path as "filePath", r.error_message as "errorMessage", r.stack_trace as "stackTrace",
        (select string_agg(s.actual, E'\\n' order by s.position) from result_steps s
          where s.result_id = r.id and s.status = 'failed') as "failedSteps"
      from latest l
      join test_results r on r.id = l.id
      where l.status = 'failed' and r.error_message is not null
        and not exists (
          select 1 from latest d
          where d.status <> 'failed' and d.branch = ${defaultBranch} and d.created_at > l.created_at
            and d.file_path = l.file_path and d.title = l.title
            and d.suite_name is not distinct from l.suite_name and d.browser is not distinct from l.browser
        )
      order by l.created_at desc, r.position
      limit ${limit}`);
    return res.rows;
  }

  /** Every suggestion of the project, newest first, and whether its test has passed since it failed. */
  async suggestions(
    projectId: string,
    defaultBranch: string | null,
    db: Executor = this.db,
  ) {
    const res = await db.execute<{
      id: string;
      status: HealStatus;
      filePath: string;
      brokenLocator: string;
      title: string;
      suiteName: string | null;
      reviewedAt: string | null;
      analyzed: boolean;
      passedSince: boolean;
      pullId: string | null;
      pullNumber: number | null;
      pullState: string | null;
    }>(sql`
      select h.id, h.status, h.file_path as "filePath", h.broken_locator as "brokenLocator", r.title,
        r.suite_name as "suiteName", h.reviewed_at as "reviewedAt", h.cause is not null as "analyzed",
        pr.id as "pullId", pr.number as "pullNumber", pr.state as "pullState",
        h.id in (
          select fixed.id from heal_events fixed
          join test_results f on f.id = fixed.result_id
          join test_runs frun on frun.id = f.run_id
          join test_results p on p.title = f.title and p.file_path = f.file_path and p.status in ('passed', 'flaky')
            and p.suite_name is not distinct from f.suite_name and p.browser is not distinct from f.browser
            and (p.created_at, p.retries) > (f.created_at, f.retries)
          join test_runs prun on prun.id = p.run_id and prun.project_id = fixed.project_id
            and prun.kind = 'automated'
            and (prun.branch is not distinct from frun.branch or prun.branch = ${defaultBranch})
          where fixed.project_id = ${projectId}
        ) as "passedSince"
      from heal_events h
      join test_results r on r.id = h.result_id
      left join pull_requests pr on pr.id = h.pull_request_id
      where h.project_id = ${projectId}
      order by h.created_at desc, h.id desc`);
    return res.rows;
  }

  /** Only what nobody decided on. */
  async removePending(ids: string[], db: Executor = this.db) {
    if (!ids.length) return;
    await db
      .delete(e)
      .where(and(inArray(e.id, ids), eq(e.status, 'pending_review')));
  }

  async result(projectId: string, resultId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        id: testResults.id,
        title: testResults.title,
        testCaseId: testResults.testCaseId,
        filePath: testResults.filePath,
        errorMessage: testResults.errorMessage,
        failedSteps,
        stackTrace: testResults.stackTrace,
        status: testResults.status,
      })
      .from(testResults)
      .innerJoin(testRuns, eq(testRuns.id, testResults.runId))
      .where(
        and(eq(testResults.id, resultId), eq(testRuns.projectId, projectId)),
      );
    return row;
  }

  /** The page snapshot Playwright attaches to a failed test (`error-context.md`), or a DOM snapshot upload. */
  async snapshotOf(resultId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        id: resultAttachments.id,
        key: resultAttachments.storageKey,
        size: resultAttachments.sizeBytes,
      })
      .from(resultAttachments)
      .where(
        and(
          eq(resultAttachments.resultId, resultId),
          sql`(${resultAttachments.name} = 'error-context.md' or ${resultAttachments.kind} = 'dom_snapshot')`,
        ),
      )
      .orderBy(desc(resultAttachments.createdAt))
      .limit(1);
    return row;
  }

  async scriptIdOfPath(
    projectId: string,
    path: string,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .select({ id: scripts.id })
      .from(scripts)
      .where(and(eq(scripts.projectId, projectId), eq(scripts.path, path)))
      .limit(1);
    return row?.id;
  }

  async addPull(
    values: typeof pullRequests.$inferInsert,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .insert(pullRequests)
      .values(values)
      .returning({ id: pullRequests.id });
    return row.id;
  }

  async setPullState(
    id: string,
    state: (typeof pullRequests.$inferSelect)['state'],
    db: Executor = this.db,
  ) {
    await db.update(pullRequests).set({ state }).where(eq(pullRequests.id, id));
  }
}
