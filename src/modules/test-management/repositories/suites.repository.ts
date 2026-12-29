import { Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { suites, testCases } from '../../../db/schema';

export type Suite = typeof suites.$inferSelect;
export type SuiteFields = Pick<
  typeof suites.$inferInsert,
  'name' | 'description' | 'parentId' | 'position' | 'kind'
>;

const s = suites;

/** Data access for `suites` (a tree per project via parent_id). */
@Injectable()
export class SuitesRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  /** Flat list ordered for tree building; caseCount = live cases directly in the suite, automatedCount = those of them a CI run takes. */
  list(projectId: string, db: Executor = this.db) {
    return db
      .select({
        id: s.id,
        parentId: s.parentId,
        kind: s.kind,
        name: s.name,
        description: s.description,
        position: s.position,
        caseCount: sql<number>`(select count(*)::int from ${testCases} c where c.suite_id = "suites"."id" and c.deleted_at is null)`,
        automatedCount: sql<number>`(select count(*)::int from ${testCases} c where c.suite_id = "suites"."id" and c.deleted_at is null and c.automated and c.status <> 'deprecated')`,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      })
      .from(s)
      .where(eq(s.projectId, projectId))
      .orderBy(asc(s.position), asc(s.name), asc(s.id));
  }

  async find(projectId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(s)
      .where(and(eq(s.projectId, projectId), eq(s.id, id)))
      .limit(1);
    return row as Suite | undefined;
  }

  /** The suite and every suite below it. */
  async subtreeIds(id: string, db: Executor = this.db): Promise<string[]> {
    const res = await db.execute<{ id: string }>(sql`
      with recursive t(id) as (
        select ${id}::uuid
        union all
        select c.id from ${s} c join t on c.parent_id = t.id
      )
      select id from t`);
    return res.rows.map((r) => r.id);
  }

  /** Next position at the end of a parent's children. */
  async nextPosition(
    projectId: string,
    parentId: string | null,
    db: Executor = this.db,
  ): Promise<number> {
    const [row] = await db
      .select({ max: sql<number | null>`max(${s.position})` })
      .from(s)
      .where(
        and(
          eq(s.projectId, projectId),
          parentId ? eq(s.parentId, parentId) : sql`${s.parentId} is null`,
        ),
      );
    return (row?.max ?? -1) + 1;
  }

  async create(
    projectId: string,
    data: SuiteFields,
    db: Executor = this.db,
  ): Promise<Suite> {
    const [row] = await db
      .insert(s)
      .values({ ...data, projectId })
      .returning();
    return row;
  }

  async update(
    id: string,
    patch: Partial<SuiteFields>,
    db: Executor = this.db,
  ) {
    const set = Object.fromEntries(
      Object.entries(patch).filter(([, v]) => v !== undefined),
    );
    if (!Object.keys(set).length) return;
    await db.update(s).set(set).where(eq(s.id, id));
  }

  /** Sub-suites go with it (FK cascade); their cases become unassigned (FK set null). */
  async delete(id: string, db: Executor = this.db) {
    await db.delete(s).where(eq(s.id, id));
  }
}
