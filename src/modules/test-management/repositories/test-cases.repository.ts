import { Injectable } from '@nestjs/common';
import { randomInt } from 'node:crypto';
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
  type SQL,
  sql,
} from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  acceptanceCriteria,
  criterionTestCases,
  projects,
  pullRequests,
  requirements,
  requirementTestCases,
  scripts,
  scriptTestCases,
  suites,
  tags,
  testCases,
  testCaseTags,
  testSteps,
  users,
} from '../../../db/schema';

export type TestCaseRow = typeof testCases.$inferSelect;
export type TestCaseFields = Pick<
  typeof testCases.$inferInsert,
  | 'suiteId'
  | 'title'
  | 'module'
  | 'priority'
  | 'type'
  | 'status'
  | 'format'
  | 'preconditions'
  | 'body'
  | 'automated'
  | 'ownerId'
>;
export type StepFields = {
  action: string;
  data?: string | null;
  expected: string;
};

export type CaseFilters = {
  q?: string;
  /** Cases in any of these suites; `null` entry = cases without a suite. */
  suiteIds?: (string | null)[];
  status?: TestCaseRow['status'][];
  priority?: TestCaseRow['priority'][];
  type?: TestCaseRow['type'][];
  lastResult?: TestCaseRow['lastResult'][];
  tags?: string[];
  automated?: boolean;
  unautomated?: boolean;
  ownerId?: string;
};
/** What `countBy` can split live cases by. */
export const CASE_GROUPS = [
  'status',
  'priority',
  'type',
  'last_result',
  'automated',
  'suite',
  'owner',
  'tag',
] as const;
export type CaseGroup = (typeof CASE_GROUPS)[number];

export const CASE_SORTS = [
  'number',
  'title',
  'priority',
  'status',
  'type',
  'lastResult',
  'updatedAt',
] as const;
export type CaseSort = (typeof CASE_SORTS)[number];

const c = testCases;
const escapeLike = (q: string) =>
  `%${q.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;

const SORT_COLUMN = {
  number: c.number,
  title: c.title,
  priority: c.priority,
  status: c.status,
  type: c.type,
  lastResult: c.lastResult,
  updatedAt: c.updatedAt,
} satisfies Record<CaseSort, unknown>;

/** Data access for `test_cases` and `test_steps`. Soft-deleted cases are hidden unless asked for. */
@Injectable()
export class TestCasesRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  /** Columns shown in lists (no steps/body). */
  private summary() {
    return {
      id: c.id,
      projectId: c.projectId,
      number: c.number,
      code: sql<string>`${projects.key} || ${c.number}`,
      title: c.title,
      module: c.module,
      suite: { id: suites.id, name: suites.name },
      priority: c.priority,
      type: c.type,
      status: c.status,
      format: c.format,
      automated: c.automated,
      lastResult: c.lastResult,
      lastRunAt: c.lastRunAt,
      owner: { id: users.id, name: users.name, color: users.color },
      tags: sql<
        string[]
      >`coalesce((select array_agg(t.name::text order by t.name) from ${testCaseTags} j join ${tags} t on t.id = j.tag_id where j.test_case_id = ${c.id}), '{}')`,
      stepCount: sql<number>`(select count(*)::int from ${testSteps} st where st.test_case_id = ${c.id})`,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    };
  }

  private base(
    columns: ReturnType<TestCasesRepository['summary']>,
    db: Executor,
  ) {
    return db
      .select(columns)
      .from(c)
      .innerJoin(projects, eq(projects.id, c.projectId))
      .leftJoin(suites, eq(suites.id, c.suiteId))
      .leftJoin(users, eq(users.id, c.ownerId));
  }

  private where(projectId: string, f: CaseFilters): SQL {
    const w: (SQL | undefined)[] = [
      eq(c.projectId, projectId),
      isNull(c.deletedAt),
    ];
    if (f.q) {
      const like = escapeLike(f.q);
      w.push(
        or(
          ilike(c.title, like),
          ilike(c.module, like),
          sql`(${projects.key} || ${c.number}) ilike ${like}`,
        ),
      );
    }
    if (f.suiteIds) {
      const ids = f.suiteIds.filter((x): x is string => x !== null);
      const none = f.suiteIds.includes(null);
      w.push(
        or(
          ids.length ? inArray(c.suiteId, ids) : undefined,
          none ? isNull(c.suiteId) : undefined,
        ) ?? sql`false`,
      );
    }
    if (f.status?.length) w.push(inArray(c.status, f.status));
    if (f.priority?.length) w.push(inArray(c.priority, f.priority));
    if (f.type?.length) w.push(inArray(c.type, f.type));
    if (f.lastResult?.length) w.push(inArray(c.lastResult, f.lastResult));
    if (f.automated !== undefined) w.push(eq(c.automated, f.automated));
    if (f.unautomated) {
      w.push(eq(c.automated, false));
      w.push(
        sql`not exists (select 1 from ${scriptTestCases} j where j.test_case_id = ${c.id})`,
      );
      w.push(
        sql`not exists (select 1 from test_results tr join test_runs run on run.id = tr.run_id where tr.test_case_id = ${c.id} and run.kind = 'automated' and tr.status = 'passed')`,
      );
    }
    if (f.ownerId) w.push(eq(c.ownerId, f.ownerId));
    if (f.tags?.length)
      w.push(
        sql`exists (select 1 from ${testCaseTags} j join ${tags} t on t.id = j.tag_id where j.test_case_id = ${c.id} and t.name in (${sql.join(
          f.tags.map((t) => sql`${t}`),
          sql`, `,
        )}))`,
      );
    return and(...w)!;
  }

  /** Counts of live cases for headers/dashboards, in one query. */
  async stats(projectId: string, db: Executor = this.db) {
    const n = (cond: SQL) =>
      sql<number>`(count(*) filter (where ${cond}))::int`;
    const [row] = await db
      .select({
        total: sql<number>`count(*)::int`,
        automated: n(sql`${c.automated}`),
        passed: n(sql`${c.lastResult} = 'passed'`),
        failed: n(sql`${c.lastResult} = 'failed'`),
        flaky: n(sql`${c.lastResult} = 'flaky'`),
        skipped: n(sql`${c.lastResult} = 'skipped'`),
        notRun: n(sql`${c.lastResult} = 'not_run'`),
        blocked: n(sql`${c.lastResult} = 'blocked'`),
        retest: n(sql`${c.lastResult} = 'retest'`),
        draft: n(sql`${c.status} = 'draft'`),
        inReview: n(sql`${c.status} = 'in_review'`),
        active: n(sql`${c.status} = 'active'`),
        deprecated: n(sql`${c.status} = 'deprecated'`),
      })
      .from(c)
      .where(and(eq(c.projectId, projectId), isNull(c.deletedAt)));
    return {
      total: row.total,
      automated: row.automated,
      byResult: {
        passed: row.passed,
        failed: row.failed,
        flaky: row.flaky,
        skipped: row.skipped,
        not_run: row.notRun,
        blocked: row.blocked,
        retest: row.retest,
      },
      byStatus: {
        draft: row.draft,
        in_review: row.inReview,
        active: row.active,
        deprecated: row.deprecated,
      },
    };
  }

  /** How many cases match, split by one field (a case with two tags counts under both for `tag`). */
  async countBy(
    projectId: string,
    filters: CaseFilters,
    by: CaseGroup,
    db: Executor = this.db,
  ) {
    const where = this.where(projectId, filters);
    const n = sql<number>`count(*)::int`;
    let rows: { key: string | null; n: number }[];
    if (by === 'tag') {
      const key = sql<string | null>`${tags.name}::text`;
      rows = await db
        .select({ key, n })
        .from(c)
        .innerJoin(projects, eq(projects.id, c.projectId))
        .innerJoin(testCaseTags, eq(testCaseTags.testCaseId, c.id))
        .innerJoin(tags, eq(tags.id, testCaseTags.tagId))
        .where(where)
        .groupBy(tags.name);
    } else {
      const key = {
        status: sql<string | null>`${c.status}::text`,
        priority: sql<string | null>`${c.priority}::text`,
        type: sql<string | null>`${c.type}::text`,
        last_result: sql<string | null>`${c.lastResult}::text`,
        automated: sql<string | null>`${c.automated}::text`,
        suite: sql<string | null>`${suites.name}::text`,
        owner: sql<string | null>`${users.email}::text`,
      }[by];
      rows = await db
        .select({ key, n })
        .from(c)
        .innerJoin(projects, eq(projects.id, c.projectId))
        .leftJoin(suites, eq(suites.id, c.suiteId))
        .leftJoin(users, eq(users.id, c.ownerId))
        .where(where)
        .groupBy(key);
    }
    const [{ total }] = await db
      .select({ total: n })
      .from(c)
      .innerJoin(projects, eq(projects.id, c.projectId))
      .where(where);
    return { total, rows };
  }

  /** How many cases match in each suite itself (null: without a suite). */
  countPerSuite(
    projectId: string,
    filters: CaseFilters,
    db: Executor = this.db,
  ) {
    return db
      .select({ suiteId: c.suiteId, count: sql<number>`count(*)::int` })
      .from(c)
      .innerJoin(projects, eq(projects.id, c.projectId))
      .where(this.where(projectId, filters))
      .groupBy(c.suiteId);
  }

  /** One page of cases plus the total matching the filters. */
  async list(
    projectId: string,
    filters: CaseFilters,
    sort: { by: CaseSort; dir: 'asc' | 'desc' },
    page: { page: number; pageSize: number },
    db: Executor = this.db,
  ) {
    const where = this.where(projectId, filters);
    const order = sort.dir === 'asc' ? asc : desc;
    const [items, [{ total }]] = await Promise.all([
      this.base(this.summary(), db)
        .where(where)
        .orderBy(order(SORT_COLUMN[sort.by]), order(c.number))
        .limit(page.pageSize)
        .offset((page.page - 1) * page.pageSize),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(c)
        .innerJoin(projects, eq(projects.id, c.projectId))
        .where(where),
    ]);
    return { items, total };
  }

  /** Summary + text fields + steps, for the drawer/editor. */
  async findDetail(
    projectId: string,
    id: string,
    opts: { withDeleted?: boolean } = {},
    db: Executor = this.db,
  ) {
    const [row] = await this.base(this.summary(), db)
      .where(
        and(
          eq(c.projectId, projectId),
          eq(c.id, id),
          opts.withDeleted ? undefined : isNull(c.deletedAt),
        ),
      )
      .limit(1);
    if (!row) return undefined;
    const [[text], steps, linkedRequirements, linkedScripts] =
      await Promise.all([
        db
          .select({
            preconditions: c.preconditions,
            body: c.body,
            createdBy: c.createdBy,
            deletedAt: c.deletedAt,
          })
          .from(c)
          .where(eq(c.id, id)),
        this.steps(id, db),
        this.linkedRequirements(id, db),
        this.linkedScripts(id, db),
      ]);
    return { ...row, ...text, steps, linkedRequirements, linkedScripts };
  }

  private async linkedRequirements(caseId: string, db: Executor = this.db) {
    const [direct, byCriterion] = await Promise.all([
      db
        .select({
          id: requirements.id,
          number: requirements.number,
          title: requirements.title,
          status: requirements.status,
        })
        .from(requirementTestCases)
        .innerJoin(
          requirements,
          eq(requirements.id, requirementTestCases.requirementId),
        )
        .where(eq(requirementTestCases.testCaseId, caseId))
        .orderBy(asc(requirements.number)),
      db
        .select({
          reqId: requirements.id,
          reqNumber: requirements.number,
          reqTitle: requirements.title,
          reqStatus: requirements.status,
          id: acceptanceCriteria.id,
          code: acceptanceCriteria.code,
          text: acceptanceCriteria.text,
          position: acceptanceCriteria.position,
        })
        .from(criterionTestCases)
        .innerJoin(
          acceptanceCriteria,
          eq(acceptanceCriteria.id, criterionTestCases.criterionId),
        )
        .innerJoin(
          requirements,
          eq(requirements.id, acceptanceCriteria.requirementId),
        )
        .where(eq(criterionTestCases.testCaseId, caseId))
        .orderBy(asc(requirements.number), asc(acceptanceCriteria.position)),
    ]);

    const map = new Map<
      string,
      {
        id: string;
        number: number;
        code: string;
        title: string;
        status: string;
        criteria: { id: string; code: string; text: string }[];
      }
    >();
    for (const r of direct) {
      map.set(r.id, {
        id: r.id,
        number: r.number,
        code: `REQ-${r.number}`,
        title: r.title,
        status: r.status,
        criteria: [],
      });
    }
    for (const row of byCriterion) {
      let entry = map.get(row.reqId);
      if (!entry) {
        entry = {
          id: row.reqId,
          number: row.reqNumber,
          code: `REQ-${row.reqNumber}`,
          title: row.reqTitle,
          status: row.reqStatus,
          criteria: [],
        };
        map.set(row.reqId, entry);
      }
      if (!entry.criteria.some((x) => x.id === row.id)) {
        entry.criteria.push({ id: row.id, code: row.code, text: row.text });
      }
    }
    return [...map.values()]
      .sort((a, b) => a.number - b.number)
      .map((r) => ({
        id: r.id,
        code: r.code,
        title: r.title,
        status: r.status,
        criteria: r.criteria,
      }));
  }

  private linkedScripts(caseId: string, db: Executor = this.db) {
    return db
      .select({
        id: scripts.id,
        path: scripts.path,
        status: scripts.status,
        lineCount: sql<number>`coalesce(${scripts.lineCount}, 0)`,
        lastResult: scripts.lastResult,
        content: scripts.content,
        pullRequest: sql<{
          number: number;
          url: string;
          state: string;
        } | null>`case when ${pullRequests.id} is null then null else json_build_object('number', ${pullRequests.number}, 'url', ${pullRequests.url}, 'state', ${pullRequests.state}) end`,
        updatedAt: scripts.updatedAt,
      })
      .from(scriptTestCases)
      .innerJoin(scripts, eq(scripts.id, scriptTestCases.scriptId))
      .leftJoin(pullRequests, eq(pullRequests.id, scripts.pullRequestId))
      .where(eq(scriptTestCases.testCaseId, caseId))
      .orderBy(asc(scripts.path));
  }

  async findIdByNumber(
    projectId: string,
    number: number,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .select({ id: c.id })
      .from(c)
      .where(
        and(
          eq(c.projectId, projectId),
          eq(c.number, number),
          isNull(c.deletedAt),
        ),
      )
      .limit(1);
    return row?.id;
  }

  /** Raw row — for rules (exists in project, deleted or not). */
  async findRow(projectId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(c)
      .where(and(eq(c.projectId, projectId), eq(c.id, id)))
      .limit(1);
    return row as TestCaseRow | undefined;
  }

  steps(caseId: string, db: Executor = this.db) {
    return db
      .select({
        action: testSteps.action,
        data: testSteps.data,
        expected: testSteps.expected,
      })
      .from(testSteps)
      .where(eq(testSteps.testCaseId, caseId))
      .orderBy(asc(testSteps.position));
  }

  /** Load preconditions, body, and ordered steps for a batch of case IDs (for full exports). */
  async listDetailsForExport(caseIds: string[], db: Executor = this.db) {
    if (!caseIds.length) {
      return {
        metaByCase: new Map<
          string,
          { preconditions: string; body: string | null; format: string }
        >(),
        stepsByCase: new Map<
          string,
          {
            position: number;
            action: string;
            data: string | null;
            expected: string;
          }[]
        >(),
      };
    }
    const [caseRows, stepRows] = await Promise.all([
      db
        .select({
          id: c.id,
          preconditions: c.preconditions,
          body: c.body,
          format: c.format,
        })
        .from(c)
        .where(inArray(c.id, caseIds)),
      db
        .select({
          testCaseId: testSteps.testCaseId,
          position: testSteps.position,
          action: testSteps.action,
          data: testSteps.data,
          expected: testSteps.expected,
        })
        .from(testSteps)
        .where(inArray(testSteps.testCaseId, caseIds))
        .orderBy(asc(testSteps.testCaseId), asc(testSteps.position)),
    ]);
    const metaByCase = new Map(
      caseRows.map((r) => [
        r.id,
        { preconditions: r.preconditions, body: r.body, format: r.format },
      ]),
    );
    const stepsByCase = new Map<
      string,
      {
        position: number;
        action: string;
        data: string | null;
        expected: string;
      }[]
    >();
    for (const s of stepRows) {
      const list = stepsByCase.get(s.testCaseId) ?? [];
      list.push({
        position: s.position,
        action: s.action,
        data: s.data,
        expected: s.expected,
      });
      stepsByCase.set(s.testCaseId, list);
    }
    return { metaByCase, stepsByCase };
  }

  /** Ids of live cases among `ids` that belong to the project (drops foreign/unknown ids). */
  async liveIds(projectId: string, ids: string[], db: Executor = this.db) {
    if (!ids.length) return [];
    const rows = await db
      .select({ id: c.id })
      .from(c)
      .where(
        and(
          eq(c.projectId, projectId),
          inArray(c.id, ids),
          isNull(c.deletedAt),
        ),
      );
    return rows.map((r) => r.id);
  }

  /** Ids of all live cases in the project that are not assigned to any suite. */
  async unsuitedIds(projectId: string, db: Executor = this.db) {
    const rows = await db
      .select({ id: c.id })
      .from(c)
      .where(
        and(eq(c.projectId, projectId), isNull(c.suiteId), isNull(c.deletedAt)),
      );
    return rows.map((r) => r.id);
  }

  /** Allocates a unique 6-digit random test case number (100000-999999) within the project. */
  private async nextRandomNumber(
    projectId: string,
    db: Executor = this.db,
  ): Promise<number> {
    for (let i = 0; i < 25; i++) {
      const candidate = randomInt(100_000, 1_000_000);
      const [existing] = await db
        .select({ id: c.id })
        .from(c)
        .where(and(eq(c.projectId, projectId), eq(c.number, candidate)))
        .limit(1);
      if (!existing) return candidate;
    }
    throw new Error('Could not allocate a unique 6-digit test case number');
  }

  async create(
    projectId: string,
    data: TestCaseFields,
    createdBy: string,
    db: Executor = this.db,
  ): Promise<TestCaseRow> {
    const number = await this.nextRandomNumber(projectId, db);
    const [row] = await db
      .insert(c)
      .values({
        ...data,
        projectId,
        createdBy,
        number,
      })
      .returning();
    return row;
  }

  async update(
    ids: string[],
    patch: Partial<TestCaseFields>,
    db: Executor = this.db,
  ) {
    const set = Object.fromEntries(
      Object.entries(patch).filter(([, v]) => v !== undefined),
    );
    if (!ids.length || !Object.keys(set).length) return;
    await db.update(c).set(set).where(inArray(c.id, ids));
  }

  /** Bumps updated_at when only steps/tags changed. */
  async touch(ids: string[], db: Executor = this.db) {
    if (!ids.length) return;
    await db
      .update(c)
      .set({ updatedAt: sql`now()` })
      .where(inArray(c.id, ids));
  }

  async setDeleted(ids: string[], deleted: boolean, db: Executor = this.db) {
    if (!ids.length) return;
    await db
      .update(c)
      .set({ deletedAt: deleted ? sql`now()` : null })
      .where(
        and(
          inArray(c.id, ids),
          deleted ? isNull(c.deletedAt) : isNotNull(c.deletedAt),
        ),
      );
  }

  /** Soft delete all live test cases belonging to any of the given suites. */
  async softDeleteBySuites(
    projectId: string,
    suiteIds: string[],
    db: Executor = this.db,
  ) {
    if (!suiteIds.length) return;
    await db
      .update(c)
      .set({ deletedAt: sql`now()` })
      .where(
        and(
          eq(c.projectId, projectId),
          inArray(c.suiteId, suiteIds),
          isNull(c.deletedAt),
        ),
      );
  }

  /** Paginated list of soft-deleted (archived) test cases, newest deletion first. */
  async listArchived(
    projectId: string,
    q: string | undefined,
    page: { page: number; pageSize: number },
    db: Executor = this.db,
  ) {
    const conds: SQL[] = [eq(c.projectId, projectId), isNotNull(c.deletedAt)];
    const term = q?.trim();
    if (term) {
      const pattern = `%${term}%`;
      const cond = or(
        ilike(c.title, pattern),
        ilike(sql`${projects.key} || ${c.number}`, pattern),
      );
      if (cond) conds.push(cond);
    }
    const where = and(...conds);

    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(c)
      .innerJoin(projects, eq(projects.id, c.projectId))
      .where(where);

    const items = await db
      .select({
        id: c.id,
        number: c.number,
        code: sql<string>`${projects.key} || ${c.number}`,
        title: c.title,
        priority: c.priority,
        type: c.type,
        status: c.status,
        automated: c.automated,
        deletedAt: c.deletedAt,
        updatedAt: c.updatedAt,
      })
      .from(c)
      .innerJoin(projects, eq(projects.id, c.projectId))
      .where(where)
      .orderBy(desc(c.deletedAt), desc(c.id))
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize);

    return { items, total };
  }

  /** Ids of archived (soft-deleted) cases in the project, optionally filtered by `ids`. */
  async archivedIds(projectId: string, ids?: string[], db: Executor = this.db) {
    const conds: SQL[] = [eq(c.projectId, projectId), isNotNull(c.deletedAt)];
    if (ids) {
      if (!ids.length) return [];
      conds.push(inArray(c.id, ids));
    }
    const rows = await db
      .select({ id: c.id })
      .from(c)
      .where(and(...conds));
    return rows.map((r) => r.id);
  }

  /** Permanently delete all archived (soft-deleted) test cases in the project. */
  async emptyArchive(projectId: string, db: Executor = this.db) {
    const rows = await db
      .delete(c)
      .where(and(eq(c.projectId, projectId), isNotNull(c.deletedAt)))
      .returning({ id: c.id });
    return rows.length;
  }

  /** Permanently delete a single archived (soft-deleted) test case in the project. */
  async permanentDeleteArchived(
    projectId: string,
    caseId: string,
    db: Executor = this.db,
  ) {
    const rows = await db
      .delete(c)
      .where(
        and(
          eq(c.projectId, projectId),
          eq(c.id, caseId),
          isNotNull(c.deletedAt),
        ),
      )
      .returning({ id: c.id });
    return rows.length > 0;
  }

  async replaceSteps(
    caseId: string,
    steps: StepFields[],
    db: Executor = this.db,
  ) {
    await db.delete(testSteps).where(eq(testSteps.testCaseId, caseId));
    if (!steps.length) return;
    await db.insert(testSteps).values(
      steps.map((st, i) => ({
        testCaseId: caseId,
        position: i + 1,
        action: st.action,
        data: st.data ?? null,
        expected: st.expected,
      })),
    );
  }
}
