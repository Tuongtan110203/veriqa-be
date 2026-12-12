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
  ownerId?: string;
};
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
      code: sql<string>`${projects.key} || '-' || ${c.number}`,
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
          sql`(${projects.key} || '-' || ${c.number}) ilike ${like}`,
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
    const [[text], steps] = await Promise.all([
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
    ]);
    return { ...row, ...text, steps };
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

  async create(
    projectId: string,
    data: TestCaseFields,
    createdBy: string,
    db: Executor = this.db,
  ): Promise<TestCaseRow> {
    const [row] = await db
      .insert(c)
      .values({
        ...data,
        projectId,
        createdBy,
        number: sql`next_project_number(${projectId}::uuid, 'test_case')`,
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
