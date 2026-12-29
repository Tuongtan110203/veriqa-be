import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  lt,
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
  projects,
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
  | 'filePath'
  | 'line'
  | 'browser'
  | 'status'
  | 'durationMs'
  | 'retries'
  | 'errorMessage'
  | 'stackTrace'
  | 'stdout'
  | 'startedAt'
  | 'executedAt'
  | 'assigneeId'
  | 'quarantined'
>;
export type ResultPatch = Partial<
  Pick<
    typeof testResults.$inferInsert,
    | 'status'
    | 'customStatus'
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
  status?: ResultStatus;
  actual?: string;
};
export type ResultFilters = {
  status?: ResultStatus[];
  /** user id; null = unassigned */
  assigneeId?: string | null;
  /** true = only results of quarantined tests, false = only the ones that count */
  quarantined?: boolean;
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
      customStatus: t.customStatus,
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
      /** the test was quarantined when this CI result arrived: it does not count */
      quarantined: t.quarantined,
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

  async list(
    runId: string,
    f: ResultFilters,
    page: { page: number; pageSize: number },
    db: Executor = this.db,
  ) {
    const w: (SQL | undefined)[] = [eq(t.runId, runId)];
    if (f.status?.length) w.push(inArray(t.status, f.status));
    if (f.assigneeId === null) w.push(isNull(t.assigneeId));
    else if (f.assigneeId) w.push(eq(t.assigneeId, f.assigneeId));
    if (f.quarantined !== undefined) w.push(eq(t.quarantined, f.quarantined));
    if (f.q) {
      const like = escapeLike(f.q);
      w.push(
        or(
          ilike(t.title, like),
          ilike(t.caseCode, like),
          ilike(t.suiteName, like),
          ilike(t.filePath, like),
          ilike(t.browser, like),
        ),
      );
    }
    const where = and(...w);
    const [items, [{ total }]] = await Promise.all([
      this.base(db)
        .where(where)
        .orderBy(asc(t.position), asc(t.id))
        .limit(page.pageSize)
        .offset((page.page - 1) * page.pageSize),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(t)
        .where(where),
    ]);
    return { items, total };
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
        automated: sql`${testCases.automated} or exists (select 1 from ${t} x join test_runs tr on tr.id = x.run_id where x.test_case_id = "test_cases"."id" and tr.kind = 'automated' and x.status = 'passed')`,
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

  /** Next 0-based position for appending results to a run. */
  async nextPosition(runId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        next: sql<number>`coalesce(max(${t.position}) + 1, 0)::int`,
      })
      .from(t)
      .where(eq(t.runId, runId));
    return row?.next ?? 0;
  }

  /** Distinct non-null browsers recorded on a run's results. */
  async browsersOfRun(runId: string, db: Executor = this.db) {
    const rows = await db
      .selectDistinct({ browser: t.browser })
      .from(t)
      .where(and(eq(t.runId, runId), sql`${t.browser} is not null`));
    return rows.map((x) => x.browser!);
  }

  /** Tests of CI runs that found no test case lately, once per name. */
  looseTests(projectId: string, days: number, db: Executor = this.db) {
    return db
      .selectDistinct({ title: t.title, caseCode: t.caseCode })
      .from(t)
      .innerJoin(testRuns, eq(testRuns.id, t.runId))
      .where(
        and(
          eq(testRuns.projectId, projectId),
          eq(testRuns.kind, 'automated'),
          sql`${testRuns.createdAt} > now() - make_interval(days => ${days}::int)`,
          isNull(t.testCaseId),
        ),
      )
      .limit(5000);
  }

  /** Links those results to the cases found for them; returns how many. */
  async linkLoose(
    projectId: string,
    days: number,
    matches: {
      title: string;
      old_code: string | null;
      case_id: string;
      code: string;
      priority: string | null;
    }[],
    db: Executor = this.db,
  ) {
    const { rowCount } = await db.execute(sql`
      update test_results r
      set test_case_id = m.case_id, case_code = m.code, priority = m.priority::priority, updated_at = now()
      from jsonb_to_recordset(${JSON.stringify(matches)}::jsonb)
             as m(title text, old_code text, case_id uuid, code text, priority text),
           test_runs run
      where run.id = r.run_id and run.project_id = ${projectId} and run.kind = 'automated'
        and run.created_at > now() - make_interval(days => ${days}::int)
        and r.test_case_id is null and r.title = m.title and r.case_code is not distinct from m.old_code`);
    return rowCount ?? 0;
  }

  /** Resolve test_cases by project key-number code (e.g. 'PAY-12' → id) or explicit UUIDs. */
  async resolveCases(
    projectId: string,
    codes: string[],
    ids: string[],
    db: Executor = this.db,
  ) {
    type Case = {
      id: string;
      code: string;
      priority: ResultRow['priority'];
      quarantined: boolean;
    };
    const byCode = new Map<string, Case>();
    const byId = new Map<string, Case>();
    if (!codes.length && !ids.length) return { byCode, byId };

    const upperCodes = [...new Set(codes.map((c) => c.toUpperCase()))];
    const conds: SQL[] = [];
    if (upperCodes.length) {
      conds.push(
        sql`upper(${projects.key} || ${testCases.number}) in (${sql.join(
          upperCodes.map((c) => sql`${c}`),
          sql`, `,
        )})`,
      );
    }
    if (ids.length) {
      conds.push(inArray(testCases.id, [...new Set(ids)]));
    }

    const rows = await db
      .select({
        id: testCases.id,
        code: sql<string>`${projects.key} || ${testCases.number}`,
        priority: testCases.priority,
        quarantined: sql<boolean>`(${testCases.quarantinedAt} is not null)`,
      })
      .from(testCases)
      .innerJoin(projects, eq(projects.id, testCases.projectId))
      .where(
        and(
          eq(testCases.projectId, projectId),
          isNull(testCases.deletedAt),
          or(...conds),
        ),
      );

    for (const r of rows) {
      byCode.set(r.code.toUpperCase(), r);
      byId.set(r.id, r);
    }
    return { byCode, byId };
  }

  async findRetryTarget(
    runId: string,
    of: {
      title: string;
      suiteName: string | null;
      filePath: string | null;
      browser: string | null;
      retries: number;
    },
    db: Executor = this.db,
  ) {
    const [row] = await db
      .select({ id: t.id, testCaseId: t.testCaseId })
      .from(t)
      .where(
        and(
          eq(t.runId, runId),
          eq(t.title, of.title),
          of.suiteName ? eq(t.suiteName, of.suiteName) : isNull(t.suiteName),
          of.filePath ? eq(t.filePath, of.filePath) : isNull(t.filePath),
          of.browser ? eq(t.browser, of.browser) : isNull(t.browser),
          lt(t.retries, of.retries),
        ),
      )
      .orderBy(desc(t.retries))
      .limit(1);
    return row;
  }

  async replaceRetryResult(
    resultId: string,
    patch: {
      status: ResultStatus;
      retries: number;
      durationMs: number;
      errorMessage?: string | null;
      stackTrace?: string | null;
      stdout: string | null;
      executedAt: string | null;
    },
    steps: Array<{
      position: number;
      action: string;
      status: ResultStatus;
      actual: string;
    }>,
    db: Executor = this.db,
  ) {
    const [updated] = await db
      .update(t)
      .set(patch)
      .where(eq(t.id, resultId))
      .returning({ id: t.id, testCaseId: t.testCaseId });
    await db.delete(resultSteps).where(eq(resultSteps.resultId, resultId));
    if (steps.length > 0) {
      await db.insert(resultSteps).values(
        steps.map((s) => ({
          resultId,
          position: s.position,
          action: s.action,
          data: null,
          expected: '',
          status: s.status,
          actual: s.actual,
        })),
      );
    }
    return updated;
  }

  /** Everything a run report shows, in four queries: tests, their steps, comments and file names. */
  /** A quarantined test of this run failed (which the run's status leaves out). */
  async hasQuarantinedFailure(runId: string, db: Executor = this.db) {
    const [row] = await db
      .select({ id: t.id })
      .from(t)
      .where(
        and(
          eq(t.runId, runId),
          eq(t.quarantined, true),
          inArray(t.status, ['failed', 'blocked']),
        ),
      )
      .limit(1);
    return !!row;
  }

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
          quarantined: t.quarantined,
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
