import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  resultAttachments,
  resultComments,
  resultSteps,
  testCases,
  testResults,
  testRuns,
  users,
} from '../../../db/schema';

export type ResultRow = typeof testResults.$inferSelect;
export type ResultStatus = ResultRow['status'];
export type ResultInsert = Pick<
  typeof testResults.$inferInsert,
  | 'runId'
  | 'projectId'
  | 'testCaseId'
  | 'position'
  | 'title'
  | 'caseCode'
  | 'suiteName'
  | 'priority'
  | 'preconditions'
  | 'format'
  | 'body'
  | 'assigneeId'
>;
export type ResultPatch = Partial<
  Pick<
    typeof testResults.$inferInsert,
    | 'status'
    | 'actualResult'
    | 'assigneeId'
    | 'durationMs'
    | 'executedBy'
    | 'executedAt'
  >
>;
export type StepInsert = {
  resultId: string;
  position: number;
  action: string;
  data: string | null;
  expected: string;
};
export type ResultFilters = {
  status?: ResultStatus[];
  /** user id; null = unassigned */
  assigneeId?: string | null;
  q?: string;
};

const t = testResults;
const assignee = alias(users, 'assignee');
const executor = alias(users, 'executor');
const escapeLike = (q: string) =>
  `%${q.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;

/** Data access for `test_results` and `result_steps`. */
@Injectable()
export class ResultsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  private summary() {
    return {
      id: t.id,
      runId: t.runId,
      testCaseId: t.testCaseId,
      position: t.position,
      caseCode: t.caseCode,
      title: t.title,
      suiteName: t.suiteName,
      priority: t.priority,
      status: t.status,
      browser: t.browser,
      filePath: t.filePath,
      assignee: { id: assignee.id, name: assignee.name, color: assignee.color },
      executedBy: {
        id: executor.id,
        name: executor.name,
        color: executor.color,
      },
      executedAt: t.executedAt,
      durationMs: t.durationMs,
      stepCount: sql<number>`(select count(*)::int from ${resultSteps} s where s.result_id = "test_results"."id")`,
      commentCount: sql<number>`(select count(*)::int from ${resultComments} c where c.result_id = "test_results"."id")`,
      attachmentCount: sql<number>`(select count(*)::int from ${resultAttachments} a where a.result_id = "test_results"."id")`,
      updatedAt: t.updatedAt,
    };
  }

  private base(db: Executor) {
    return db
      .select(this.summary())
      .from(t)
      .leftJoin(assignee, eq(assignee.id, t.assigneeId))
      .leftJoin(executor, eq(executor.id, t.executedBy));
  }

  async list(runId: string, f: ResultFilters, db: Executor = this.db) {
    const w: (SQL | undefined)[] = [eq(t.runId, runId)];
    if (f.status?.length) w.push(inArray(t.status, f.status));
    if (f.assigneeId === null) w.push(isNull(t.assigneeId));
    else if (f.assigneeId) w.push(eq(t.assigneeId, f.assigneeId));
    if (f.q) {
      const like = escapeLike(f.q);
      w.push(
        or(
          ilike(t.title, like),
          ilike(t.caseCode, like),
          ilike(t.suiteName, like),
        ),
      );
    }
    return this.base(db)
      .where(and(...w))
      .orderBy(asc(t.position), asc(t.id));
  }

  async findDetail(runId: string, resultId: string, db: Executor = this.db) {
    const [row] = await this.base(db)
      .where(and(eq(t.runId, runId), eq(t.id, resultId)))
      .limit(1);
    if (!row) return undefined;
    const [[text], steps] = await Promise.all([
      db
        .select({
          preconditions: t.preconditions,
          format: t.format,
          body: t.body,
          actualResult: t.actualResult,
          line: t.line,
          retries: t.retries,
          errorMessage: t.errorMessage,
          stackTrace: t.stackTrace,
          stdout: t.stdout,
        })
        .from(t)
        .where(eq(t.id, resultId)),
      this.steps(resultId, db),
    ]);
    return { ...row, ...text, steps };
  }

  async findRow(runId: string, resultId: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(t)
      .where(and(eq(t.runId, runId), eq(t.id, resultId)))
      .limit(1);
    return row as ResultRow | undefined;
  }

  /** Ids (of those given) that belong to the run. */
  async idsInRun(runId: string, ids: string[], db: Executor = this.db) {
    const rows = await db
      .select({ id: t.id, testCaseId: t.testCaseId })
      .from(t)
      .where(and(eq(t.runId, runId), inArray(t.id, ids)));
    return rows;
  }

  async insertMany(rows: ResultInsert[], db: Executor = this.db) {
    if (!rows.length) return [];
    const out: { id: string; testCaseId: string | null; position: number }[] =
      [];
    // Stay well under Postgres' 65k bind-parameter limit.
    for (let i = 0; i < rows.length; i += 500)
      out.push(
        ...(await db
          .insert(t)
          .values(rows.slice(i, i + 500))
          .returning({
            id: t.id,
            testCaseId: t.testCaseId,
            position: t.position,
          })),
      );
    return out;
  }

  async insertSteps(rows: StepInsert[], db: Executor = this.db) {
    for (let i = 0; i < rows.length; i += 1000)
      await db.insert(resultSteps).values(rows.slice(i, i + 1000));
  }

  async update(ids: string[], patch: ResultPatch, db: Executor = this.db) {
    const set = Object.fromEntries(
      Object.entries(patch).filter(([, v]) => v !== undefined),
    );
    if (ids.length && Object.keys(set).length)
      await db.update(t).set(set).where(inArray(t.id, ids));
  }

  steps(resultId: string, db: Executor = this.db) {
    return db
      .select({
        id: resultSteps.id,
        position: resultSteps.position,
        action: resultSteps.action,
        data: resultSteps.data,
        expected: resultSteps.expected,
        status: resultSteps.status,
        actual: resultSteps.actual,
        updatedAt: resultSteps.updatedAt,
      })
      .from(resultSteps)
      .where(eq(resultSteps.resultId, resultId))
      .orderBy(asc(resultSteps.position));
  }

  async findStep(resultId: string, stepId: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(resultSteps)
      .where(
        and(eq(resultSteps.resultId, resultId), eq(resultSteps.id, stepId)),
      )
      .limit(1);
    return row;
  }

  async updateStep(
    stepId: string,
    patch: { status?: ResultStatus; actual?: string; updatedBy: string },
    db: Executor = this.db,
  ) {
    const set = Object.fromEntries(
      Object.entries(patch).filter(([, v]) => v !== undefined),
    );
    await db.update(resultSteps).set(set).where(eq(resultSteps.id, stepId));
  }

  /** Results of a run with these statuses, with their steps (to copy into a rerun). */
  async forRerun(
    runId: string,
    statuses: ResultStatus[],
    db: Executor = this.db,
  ) {
    const rows = await db
      .select()
      .from(t)
      .where(and(eq(t.runId, runId), inArray(t.status, statuses)))
      .orderBy(asc(t.position));
    const steps = rows.length
      ? await db
          .select()
          .from(resultSteps)
          .where(
            inArray(
              resultSteps.resultId,
              rows.map((x) => x.id),
            ),
          )
          .orderBy(asc(resultSteps.position))
      : [];
    return { rows, steps };
  }

  /** Every run a test case took part in, newest first (drawer "Runs" tab). */
  caseHistory(
    projectId: string,
    caseId: string,
    limit: number,
    db: Executor = this.db,
  ) {
    return db
      .select({
        id: t.id,
        status: t.status,
        executedAt: t.executedAt,
        executedBy: {
          id: executor.id,
          name: executor.name,
          color: executor.color,
        },
        durationMs: t.durationMs,
        browser: t.browser,
        actualResult: t.actualResult,
        run: {
          id: testRuns.id,
          number: testRuns.number,
          name: testRuns.name,
          kind: testRuns.kind,
          status: testRuns.status,
          environment: testRuns.environment,
          build: testRuns.build,
          createdAt: testRuns.createdAt,
        },
      })
      .from(t)
      .innerJoin(testRuns, eq(testRuns.id, t.runId))
      .leftJoin(executor, eq(executor.id, t.executedBy))
      .where(and(eq(t.projectId, projectId), eq(t.testCaseId, caseId)))
      .orderBy(desc(t.createdAt))
      .limit(limit);
  }

  /**
   * test_cases.last_result / last_run_at = the most recently executed result of each case
   * (or not_run when none is left, e.g. after a run is deleted).
   */
  async refreshCaseLastResult(caseIds: string[], db: Executor = this.db) {
    if (!caseIds.length) return;
    await db
      .update(testCases)
      .set({
        lastResult: sql`coalesce((select x.status from ${t} x where x.test_case_id = "test_cases"."id" and x.executed_at is not null order by x.executed_at desc limit 1), 'not_run')`,
        lastRunAt: sql`(select max(x.executed_at) from ${t} x where x.test_case_id = "test_cases"."id")`,
      })
      .where(inArray(testCases.id, caseIds));
  }

  async caseIdsOfRun(runId: string, db: Executor = this.db) {
    const rows = await db
      .selectDistinct({ id: t.testCaseId })
      .from(t)
      .where(and(eq(t.runId, runId), sql`${t.testCaseId} is not null`));
    return rows.map((x) => x.id!);
  }

  /** Everything a run report shows, in four queries: tests, their steps, comments and file names. */
  async forReport(runId: string, db: Executor = this.db) {
    const [results, steps, comments, files] = await Promise.all([
      db
        .select({
          id: t.id,
          position: t.position,
          caseCode: t.caseCode,
          title: t.title,
          suiteName: t.suiteName,
          priority: t.priority,
          status: t.status,
          preconditions: t.preconditions,
          format: t.format,
          body: t.body,
          actualResult: t.actualResult,
          durationMs: t.durationMs,
          assignee: assignee.name,
          executedBy: executor.name,
          executedAt: t.executedAt,
        })
        .from(t)
        .leftJoin(assignee, eq(assignee.id, t.assigneeId))
        .leftJoin(executor, eq(executor.id, t.executedBy))
        .where(eq(t.runId, runId))
        .orderBy(asc(t.position), asc(t.id)),
      db
        .select({
          resultId: resultSteps.resultId,
          position: resultSteps.position,
          action: resultSteps.action,
          data: resultSteps.data,
          expected: resultSteps.expected,
          status: resultSteps.status,
          actual: resultSteps.actual,
        })
        .from(resultSteps)
        .innerJoin(t, eq(t.id, resultSteps.resultId))
        .where(eq(t.runId, runId))
        .orderBy(asc(resultSteps.resultId), asc(resultSteps.position)),
      db
        .select({
          resultId: resultComments.resultId,
          author: users.name,
          body: resultComments.body,
          createdAt: resultComments.createdAt,
        })
        .from(resultComments)
        .innerJoin(t, eq(t.id, resultComments.resultId))
        .leftJoin(users, eq(users.id, resultComments.authorId))
        .where(eq(t.runId, runId))
        .orderBy(asc(resultComments.createdAt)),
      db
        .select({
          id: resultAttachments.id,
          resultId: resultAttachments.resultId,
          stepId: resultAttachments.stepId,
          name: resultAttachments.name,
          kind: resultAttachments.kind,
          contentType: resultAttachments.contentType,
          size: sql<number>`${resultAttachments.sizeBytes}::int`,
        })
        .from(resultAttachments)
        .innerJoin(t, eq(t.id, resultAttachments.resultId))
        .where(eq(t.runId, runId))
        .orderBy(asc(resultAttachments.createdAt)),
    ]);
    return { results, steps, comments, files };
  }
}
