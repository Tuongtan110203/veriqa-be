import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lt,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  projects,
  suites,
  tags,
  testCases,
  testCaseTags,
  testResults,
  testRuns,
  testSteps,
  users,
} from '../../../db/schema';

export type RunRow = typeof testRuns.$inferSelect;
export type RunInsert = Pick<
  typeof testRuns.$inferInsert,
  | 'projectId'
  | 'kind'
  | 'name'
  | 'description'
  | 'status'
  | 'trigger'
  | 'environment'
  | 'build'
  | 'branch'
  | 'commitSha'
  | 'ciProvider'
  | 'ciUrl'
  | 'browsers'
  | 'apiTokenId'
  | 'triggeredBy'
  | 'rerunOfId'
  | 'runGroupId'
  | 'startedAt'
>;
export type RunPatch = Partial<
  Pick<
    typeof testRuns.$inferInsert,
    | 'name'
    | 'description'
    | 'environment'
    | 'build'
    | 'browsers'
    | 'runGroupId'
    | 'status'
    | 'finishedAt'
    | 'durationMs'
    | 'ciUrl'
  >
>;
export type RunFilters = {
  kind?: RunRow['kind'];
  status?: RunRow['status'][];
  environment?: RunRow['environment'];
  runGroupId?: string;
  q?: string;
};
export const RUN_GROUPS = ['status', 'kind', 'environment'] as const;
export type RunGroup = (typeof RUN_GROUPS)[number];
/** A test case copied into a manual run. */
export type CaseSnapshot = {
  id: string;
  code: string;
  title: string;
  suiteName: string | null;
  priority: (typeof testCases.$inferSelect)['priority'];
  preconditions: string;
  format: (typeof testCases.$inferSelect)['format'];
  body: string | null;
};

const r = testRuns;
const escapeLike = (q: string) =>
  `%${q.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;

/** Data access for `test_runs` (and reading the cases a new run copies). */
@Injectable()
export class RunsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  private columns() {
    return {
      id: r.id,
      projectId: r.projectId,
      number: r.number,
      kind: r.kind,
      name: r.name,
      description: r.description,
      status: r.status,
      trigger: r.trigger,
      environment: r.environment,
      build: r.build,
      branch: r.branch,
      commitSha: r.commitSha,
      ciProvider: r.ciProvider,
      ciUrl: r.ciUrl,
      reportUrl: r.reportUrl,
      browsers: r.browsers,
      rerunOfId: r.rerunOfId,
      runGroupId: r.runGroupId,
      createdBy: { id: users.id, name: users.name, color: users.color },
      total: r.total,
      passed: r.passed,
      failed: r.failed,
      skipped: r.skipped,
      flaky: r.flaky,
      blocked: r.blocked,
      retest: r.retest,
      untested: r.untested,
      /** executed results of quarantined tests (CI runs): in none of passed, failed, flaky and blocked */
      quarantined: r.quarantined,
      progress: r.progress,
      durationMs: r.durationMs,
      /** failure clusters (AI Failure Analysis) with a failure in this run; 0 = not analyzed */
      failureClusters: sql<number>`(select count(distinct fo.cluster_id)::int from failure_occurrences fo join test_results tr on tr.id = fo.result_id where tr.run_id = "test_runs"."id")`,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  async list(
    projectId: string,
    f: RunFilters,
    page: { page: number; pageSize: number },
    db: Executor = this.db,
  ) {
    const where = this.where(projectId, f);
    const [items, [{ total }]] = await Promise.all([
      db
        .select(this.columns())
        .from(r)
        .leftJoin(users, eq(users.id, r.triggeredBy))
        .where(where)
        .orderBy(desc(r.number))
        .limit(page.pageSize)
        .offset((page.page - 1) * page.pageSize),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(r)
        .where(where),
    ]);
    return { items, total };
  }

  /** How many runs match, split by one field. */
  async countBy(
    projectId: string,
    f: RunFilters,
    by: RunGroup,
    db: Executor = this.db,
  ) {
    const where = this.where(projectId, f);
    const key = {
      status: sql<string | null>`${r.status}::text`,
      kind: sql<string | null>`${r.kind}::text`,
      environment: sql<string | null>`${r.environment}::text`,
    }[by];
    const n = sql<number>`count(*)::int`;
    const [rows, [{ total }]] = await Promise.all([
      db.select({ key, n }).from(r).where(where).groupBy(key),
      db.select({ total: n }).from(r).where(where),
    ]);
    return { total, rows };
  }

  private where(projectId: string, f: RunFilters) {
    const w: (SQL | undefined)[] = [eq(r.projectId, projectId)];
    if (f.kind) w.push(eq(r.kind, f.kind));
    if (f.status?.length) w.push(inArray(r.status, f.status));
    if (f.environment) w.push(eq(r.environment, f.environment));
    if (f.runGroupId === 'none') w.push(sql`${r.runGroupId} is null`);
    else if (f.runGroupId) w.push(eq(r.runGroupId, f.runGroupId));
    if (f.q) {
      const like = escapeLike(f.q.replace(/^#/, ''));
      w.push(
        or(
          ilike(r.name, like),
          ilike(r.build, like),
          ilike(r.branch, like),
          sql`${r.number}::text ilike ${like}`,
        ),
      );
    }
    return and(...w);
  }

  async find(projectId: string, runId: string, db: Executor = this.db) {
    const [row] = await db
      .select(this.columns())
      .from(r)
      .leftJoin(users, eq(users.id, r.triggeredBy))
      .where(and(eq(r.projectId, projectId), eq(r.id, runId)))
      .limit(1);
    return row;
  }

  async findByNumber(
    projectId: string,
    number: number,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .select(this.columns())
      .from(r)
      .leftJoin(users, eq(users.id, r.triggeredBy))
      .where(and(eq(r.projectId, projectId), eq(r.number, number)))
      .limit(1);
    return row;
  }

  /** Locks the run row so concurrent edits of its results recount in order. */
  async lock(projectId: string, runId: string, db: Executor) {
    const [row] = await db
      .select()
      .from(r)
      .where(and(eq(r.projectId, projectId), eq(r.id, runId)))
      .for('update');
    return row as RunRow | undefined;
  }

  async create(values: RunInsert, db: Executor = this.db) {
    const [row] = await db
      .insert(r)
      .values({
        ...values,
        number: sql`next_project_number(${values.projectId}::uuid, 'test_run')`,
      })
      .returning({ id: r.id });
    return row.id;
  }

  /** Claims the oldest queued CI run since then (if any) when its results start to arrive. */
  async claimQueuedCiRun(
    projectId: string,
    branch: string | null,
    since: string,
    patch: Partial<RunInsert>,
    db: Executor = this.db,
  ): Promise<string | null> {
    const conds: SQL[] = [
      eq(r.projectId, projectId),
      eq(r.kind, 'automated'),
      inArray(r.trigger, ['ci', 'schedule']),
      eq(r.status, 'queued'),
      gte(r.createdAt, since),
    ];
    if (branch) conds.push(eq(r.branch, branch));
    const [queued] = await db
      .select({
        id: r.id,
        trigger: r.trigger,
        description: r.description,
      })
      .from(r)
      .where(and(...conds))
      .orderBy(asc(r.createdAt))
      .limit(1);
    if (!queued) return null;
    const { name, description, ...rest } = patch;
    await db
      .update(r)
      .set({
        ...rest,
        // a scheduled run keeps the name its schedule gave it, a run of chosen suites theirs
        ...(queued.trigger !== 'schedule' && !queued.description && { name }),
        ...(!queued.description && { description }),
        status: 'running',
      })
      .where(eq(r.id, queued.id));
    return queued.id;
  }

  /** Automated runs still open that GitHub Actions is (or will be) filling. */
  openCiRuns(projectId: string, db: Executor = this.db) {
    return db
      .select({
        id: r.id,
        status: r.status,
        branch: r.branch,
        ciUrl: r.ciUrl,
        createdAt: r.createdAt,
      })
      .from(r)
      .where(
        and(
          eq(r.projectId, projectId),
          eq(r.kind, 'automated'),
          eq(r.ciProvider, 'github_actions'),
          inArray(r.status, ['queued', 'running']),
        ),
      );
  }

  /** Which of these CI addresses already belong to a run of the project. */
  async knownCiUrls(
    projectId: string,
    urls: string[],
    db: Executor = this.db,
  ): Promise<string[]> {
    if (!urls.length) return [];
    const rows = await db
      .selectDistinct({ url: r.ciUrl })
      .from(r)
      .where(and(eq(r.projectId, projectId), inArray(r.ciUrl, urls)));
    return rows.flatMap((row) => row.url ?? []);
  }

  /** Sets the report of every run one CI job sent; answers how many there are. */
  async setReportUrl(
    projectId: string,
    ciUrl: string,
    reportUrl: string,
    db: Executor = this.db,
  ) {
    const rows = await db
      .update(r)
      .set({ reportUrl })
      .where(
        and(
          eq(r.projectId, projectId),
          eq(r.kind, 'automated'),
          eq(r.ciUrl, ciUrl),
        ),
      )
      .returning({ id: r.id });
    return rows.length;
  }

  /** Runs Veriqa asked CI for that nobody answered: nothing can fill them any more. */
  async cancelQueued(before: string, db: Executor = this.db) {
    await db
      .update(r)
      .set({ status: 'cancelled', finishedAt: sql`now()` })
      .where(
        and(
          eq(r.status, 'queued'),
          eq(r.kind, 'automated'),
          inArray(r.trigger, ['ci', 'schedule']),
          lt(r.createdAt, before),
        ),
      );
  }

  async update(runId: string, patch: RunPatch, db: Executor = this.db) {
    const set = Object.fromEntries(
      Object.entries(patch).filter(([, v]) => v !== undefined),
    );
    if (Object.keys(set).length)
      await db.update(r).set(set).where(eq(r.id, runId));
  }

  async delete(runId: string, db: Executor = this.db) {
    await db.delete(r).where(eq(r.id, runId));
  }

  /** Totals + progress from the run's results. */
  async recount(runId: string, db: Executor = this.db) {
    const n = (s: string) =>
      sql`(select count(*) from ${testResults} x where x.run_id = ${runId} and x.status = ${s})::int`;
    // a quarantined test ran, but its result counts for nothing: it goes to its own number instead
    const counted = (s: string) =>
      sql`(select count(*) from ${testResults} x where x.run_id = ${runId} and x.status = ${s} and not x.quarantined)::int`;
    const total = sql`(select count(*) from ${testResults} x where x.run_id = ${runId})::int`;
    await db
      .update(r)
      .set({
        total: sql`${total}`,
        passed: sql`${counted('passed')}`,
        failed: sql`${counted('failed')}`,
        skipped: sql`${n('skipped')}`,
        flaky: sql`${counted('flaky')}`,
        blocked: sql`${counted('blocked')}`,
        quarantined: sql`(select count(*) from ${testResults} x where x.run_id = ${runId} and x.quarantined and x.status in ('passed', 'failed', 'flaky', 'blocked'))::int`,
        retest: sql`${n('retest')}`,
        untested: sql`${n('not_run')}`,
        progress: sql`case when ${total} = 0 then 0 else (100 * (${total} - ${n('not_run')}) / ${total}) end`,
      })
      .where(eq(r.id, runId));
  }

  /**
   * Live, non-deprecated cases picked for a new run — by id, by suite (with sub-suites), by tag or all — ordered
   * like the suite tree (suite path, then case number). Ids from another project are ignored.
   */
  async pickCases(
    projectId: string,
    pick: {
      caseIds?: string[];
      suiteIds?: string[];
      tags?: string[];
      all?: boolean;
    },
    db: Executor = this.db,
  ): Promise<CaseSnapshot[]> {
    const c = testCases;
    const any: SQL[] = [];
    if (pick.all) any.push(sql`true`);
    if (pick.caseIds?.length) any.push(inArray(c.id, pick.caseIds));
    if (pick.suiteIds?.length)
      any.push(sql`${c.suiteId} in (
        with recursive tree as (
          select s.id from ${suites} s
          where s.project_id = ${projectId}
            and s.id in (${sql.join(
              pick.suiteIds.map((id) => sql`${id}::uuid`),
              sql`, `,
            )})
          union
          select s.id from ${suites} s join tree t on s.parent_id = t.id
        ) select id from tree)`);
    if (pick.tags?.length)
      any.push(sql`exists (
        select 1 from ${testCaseTags} j join ${tags} t on t.id = j.tag_id
        where j.test_case_id = ${c.id} and t.name in (${sql.join(
          pick.tags.map((name) => sql`${name}`),
          sql`, `,
        )}))`);
    if (!any.length) return [];

    return db
      .select({
        id: c.id,
        code: sql<string>`${projects.key} || ${c.number}`,
        title: c.title,
        suiteName: suites.name,
        priority: c.priority,
        preconditions: c.preconditions,
        format: c.format,
        body: c.body,
      })
      .from(c)
      .innerJoin(projects, eq(projects.id, c.projectId))
      .leftJoin(suites, eq(suites.id, c.suiteId))
      .where(
        and(
          eq(c.projectId, projectId),
          sql`${c.deletedAt} is null`,
          sql`${c.status} <> 'deprecated'`,
          or(...any),
        ),
      )
      .orderBy(
        sql`${suites.position} nulls last`,
        asc(suites.name),
        // as they were written: case numbers are random
        asc(c.createdAt),
        asc(c.id),
      );
  }

  /** Key and name of the project, for report headers and file names. */
  async projectLabel(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .select({ key: projects.key, name: projects.name })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    return row;
  }

  async caseSteps(caseIds: string[], db: Executor = this.db) {
    if (!caseIds.length) return [];
    return db
      .select({
        caseId: testSteps.testCaseId,
        position: testSteps.position,
        action: testSteps.action,
        data: testSteps.data,
        expected: testSteps.expected,
      })
      .from(testSteps)
      .where(inArray(testSteps.testCaseId, caseIds))
      .orderBy(asc(testSteps.testCaseId), asc(testSteps.position));
  }
}
