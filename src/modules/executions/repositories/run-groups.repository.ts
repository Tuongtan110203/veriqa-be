import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  eq,
  inArray,
  isNull,
  not,
  notInArray,
  type SQL,
  sql,
} from 'drizzle-orm';
import { isSetup } from '../../../common/setup-results';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  runGroups,
  suites,
  testCases,
  testResults,
  testRuns,
} from '../../../db/schema';
import {
  groupAtPath,
  groupOfRun,
  type RunTests,
  splitPath,
} from '../run-grouping';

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
        suiteId: g.suiteId,
        position: g.position,
        createdAt: g.createdAt,
        updatedAt: g.updatedAt,
      })
      .from(g)
      .where(
        kind
          ? and(eq(g.projectId, projectId), eq(g.kind, kind))
          : eq(g.projectId, projectId),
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
      stats.map((s) => [
        s.runGroupId!,
        { runCount: s.runCount, testCount: s.testCount },
      ]),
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
      suiteId?: string;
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
        suiteId: data.suiteId ?? null,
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

  /** One change of the groups of a project at a time. */
  async lock(projectId: string, db: Executor) {
    await db.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`run-groups:${projectId}`}, 0))`,
    );
  }

  /** The groups of one kind with what places runs in them. */
  nodes(projectId: string, kind: RunGroupRow['kind'], db: Executor = this.db) {
    return db
      .select({
        id: g.id,
        parentId: g.parentId,
        name: g.name,
        suiteId: g.suiteId,
        position: g.position,
      })
      .from(g)
      .where(and(eq(g.projectId, projectId), eq(g.kind, kind)));
  }

  suites(projectId: string, db: Executor = this.db) {
    return db
      .select({ id: suites.id, parentId: suites.parentId, name: suites.name })
      .from(suites)
      .where(eq(suites.projectId, projectId))
      .orderBy(asc(suites.position), asc(suites.name), asc(suites.id));
  }

  async linkSuite(groupId: string, suiteId: string, db: Executor = this.db) {
    await db
      .update(g)
      .set({ suiteId, updatedAt: new Date().toISOString() })
      .where(eq(g.id, groupId));
  }

  /** The CI group at an explicit path (e.g. "Authentication/Login"). */
  async automatedGroupByPath(
    projectId: string,
    path: string,
    db: Executor = this.db,
  ): Promise<string | null> {
    const segments = splitPath(path);
    if (!segments.length) return null;
    return groupAtPath(await this.nodes(projectId, 'automated', db), segments);
  }

  /** The group the tests of a CI run belong to. */
  async groupForRun(
    projectId: string,
    runId: string,
    db: Executor = this.db,
  ): Promise<string | null> {
    const groups = await this.nodes(projectId, 'automated', db);
    if (!groups.length) return null;
    return groupOfRun(
      groups,
      await this.suites(projectId, db),
      await this.testsOf(eq(testResults.runId, runId), db),
    );
  }

  /** Puts the finished CI runs that are in no group where their tests belong. */
  async sortLooseRuns(projectId: string, db: Executor = this.db) {
    const groups = await this.nodes(projectId, 'automated', db);
    if (!groups.length) return 0;
    const byRun = new Map<string, RunTests[]>();
    for (const row of await this.testsOf(
      inArray(
        testResults.runId,
        db
          .select({ id: r.id })
          .from(r)
          .where(
            and(
              eq(r.projectId, projectId),
              eq(r.kind, 'automated'),
              isNull(r.runGroupId),
              notInArray(r.status, ['queued', 'running']),
            ),
          ),
      ),
      db,
    ))
      byRun.set(row.runId, [...(byRun.get(row.runId) ?? []), row]);

    const all = await this.suites(projectId, db);
    const runsOf = new Map<string, string[]>();
    for (const [runId, tests] of byRun) {
      const group = groupOfRun(groups, all, tests);
      if (group) runsOf.set(group, [...(runsOf.get(group) ?? []), runId]);
    }
    let moved = 0;
    for (const [runGroupId, ids] of runsOf) {
      const rows = await db
        .update(r)
        .set({ runGroupId })
        .where(and(inArray(r.id, ids), isNull(r.runGroupId)))
        .returning({ id: r.id });
      moved += rows.length;
    }
    return moved;
  }

  /** How many tests each run has per suite, without its setup steps. */
  private testsOf(where: SQL, db: Executor) {
    return db
      .select({
        runId: testResults.runId,
        suiteId: testCases.suiteId,
        suiteName: testResults.suiteName,
        n: sql<number>`count(*)::int`,
      })
      .from(testResults)
      .leftJoin(testCases, eq(testCases.id, testResults.testCaseId))
      .where(and(where, not(isSetup)))
      .groupBy(testResults.runId, testCases.suiteId, testResults.suiteName);
  }
}
