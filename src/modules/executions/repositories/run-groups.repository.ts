import { Injectable } from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { runGroups, testRuns } from '../../../db/schema';

export type RunGroupRow = typeof runGroups.$inferSelect;

const g = runGroups;
const r = testRuns;

@Injectable()
export class RunGroupsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async list(
    projectId: string,
    kind?: RunGroupRow['kind'],
    db: Executor = this.db,
  ) {
    const groups = await db
      .select({
        id: g.id,
        projectId: g.projectId,
        parentId: g.parentId,
        kind: g.kind,
        name: g.name,
        position: g.position,
        createdAt: g.createdAt,
        updatedAt: g.updatedAt,
      })
      .from(g)
      .where(
        kind ? and(eq(g.projectId, projectId), eq(g.kind, kind)) : eq(g.projectId, projectId),
      )
      .orderBy(asc(g.position), asc(g.createdAt), asc(g.name));

    const stats = await db
      .select({
        runGroupId: r.runGroupId,
        runCount: sql<number>`count(*)::int`,
        testCount: sql<number>`coalesce(sum(${r.total}), 0)::int`,
      })
      .from(r)
      .where(and(eq(r.projectId, projectId), sql`${r.runGroupId} is not null`))
      .groupBy(r.runGroupId);

    const byGroup = new Map(
      stats.map((s) => [s.runGroupId!, { runCount: s.runCount, testCount: s.testCount }]),
    );
    return groups.map((row) => ({
      ...row,
      runCount: byGroup.get(row.id)?.runCount ?? 0,
      testCount: byGroup.get(row.id)?.testCount ?? 0,
    }));
  }

  async find(projectId: string, groupId: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(g)
      .where(and(eq(g.projectId, projectId), eq(g.id, groupId)))
      .limit(1);
    return row;
  }

  async nextPosition(
    projectId: string,
    parentId: string | null,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .select({ max: sql<number>`coalesce(max(${g.position}), -1)::int` })
      .from(g)
      .where(
        and(
          eq(g.projectId, projectId),
          parentId ? eq(g.parentId, parentId) : isNull(g.parentId),
        ),
      );
    return (row?.max ?? -1) + 1;
  }

  async create(
    projectId: string,
    data: {
      name: string;
      kind: RunGroupRow['kind'];
      parentId: string | null;
      position: number;
    },
    db: Executor = this.db,
  ) {
    const [row] = await db
      .insert(g)
      .values({
        projectId,
        name: data.name,
        kind: data.kind,
        parentId: data.parentId,
        position: data.position,
      })
      .returning();
    return row;
  }

  async update(
    projectId: string,
    groupId: string,
    patch: Partial<{ name: string; parentId: string | null; position: number }>,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .update(g)
      .set({ ...patch, updatedAt: new Date().toISOString() })
      .where(and(eq(g.projectId, projectId), eq(g.id, groupId)))
      .returning();
    return row;
  }

  async remove(projectId: string, groupId: string, db: Executor = this.db) {
    const [row] = await db
      .delete(g)
      .where(and(eq(g.projectId, projectId), eq(g.id, groupId)))
      .returning({ id: g.id });
    return row;
  }

  async hasCycle(
    projectId: string,
    groupId: string,
    candidateParentId: string,
    db: Executor = this.db,
  ): Promise<boolean> {
    if (groupId === candidateParentId) return true;
    const rows = await db
      .select({ id: g.id, parentId: g.parentId })
      .from(g)
      .where(eq(g.projectId, projectId));
    const parentOf = new Map(rows.map((row) => [row.id, row.parentId]));
    let cur: string | null | undefined = candidateParentId;
    const seen = new Set<string>();
    while (cur) {
      if (cur === groupId) return true;
      if (seen.has(cur)) break;
      seen.add(cur);
      cur = parentOf.get(cur);
    }
    return false;
  }
}
