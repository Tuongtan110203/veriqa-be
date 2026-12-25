import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  notExists,
  sql,
} from 'drizzle-orm';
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
      .orderBy(desc(e.createdAt), desc(e.id))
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

  // ── what a failure is made of ──
  /** Failed CI results of the last days that have no suggestion yet. */
  async unhealedFailures(
    projectId: string,
    since: string,
    limit: number,
    db: Executor = this.db,
  ) {
    return db
      .select({
        id: testResults.id,
        title: testResults.title,
        testCaseId: testResults.testCaseId,
        filePath: testResults.filePath,
        errorMessage: testResults.errorMessage,
        failedSteps,
        stackTrace: testResults.stackTrace,
      })
      .from(testResults)
      .innerJoin(testRuns, eq(testRuns.id, testResults.runId))
      .where(
        and(
          eq(testRuns.projectId, projectId),
          eq(testRuns.kind, 'automated'),
          eq(testResults.status, 'failed'),
          isNotNull(testResults.filePath),
          isNotNull(testResults.errorMessage),
          gte(testResults.createdAt, since),
          notExists(
            db
              .select({ one: sql`1` })
              .from(e)
              .where(eq(e.resultId, testResults.id)),
          ),
        ),
      )
      .orderBy(desc(testResults.createdAt))
      .limit(limit);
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
}
