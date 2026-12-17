import { Injectable } from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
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

  /** Splits a group/suite path like "Authentication / Login" into normalized segments. */
  private splitPath(raw: string): string[] {
    return raw
      .split(/[/>]/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
  }

  /** Builds normalized parent->child name paths for tree nodes. */
  private buildPaths(
    nodes: Array<{ id: string; parentId: string | null; name: string }>,
  ): Map<string, string[]> {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const cache = new Map<string, string[]>();
    const resolve = (id: string, seen = new Set<string>()): string[] => {
      const hit = cache.get(id);
      if (hit) return hit;
      const node = byId.get(id);
      if (!node || seen.has(id)) return [];
      seen.add(id);
      const path = node.parentId
        ? [...resolve(node.parentId, seen), node.name.trim().toLowerCase()]
        : [node.name.trim().toLowerCase()];
      cache.set(id, path);
      return path;
    };
    for (const n of nodes) resolve(n.id);
    return cache;
  }

  /**
   * Strips redundant parent prefix from a child suite name, e.g.
   * ["authentication", "authentication - login"] -> ["authentication", "login"].
   */
  private stripParentPrefix(segments: string[]): string[] {
    if (segments.length < 2) return segments;
    return segments.map((seg, i) => {
      if (i === 0) return seg;
      const prev = segments[i - 1];
      for (const sep of [' - ', ': ', ' / ', '_']) {
        if (seg.startsWith(prev + sep)) {
          const rest = seg.slice((prev + sep).length).trim();
          if (rest) return rest;
        }
      }
      return seg;
    });
  }

  /** Matches a normalized segment path against automated run groups (exact path first, then unique leaf). */
  private matchAutomatedSegments(
    groups: Array<{ id: string; parentId: string | null; name: string }>,
    segments: string[],
    allowLeafFallback = true,
  ): string | null {
    if (!segments.length || !groups.length) return null;
    const paths = this.buildPaths(groups);
    const variants = [segments];
    const stripped = this.stripParentPrefix(segments);
    if (stripped.join('\u0000') !== segments.join('\u0000')) {
      variants.push(stripped);
    }

    for (const variant of variants) {
      const targetKey = variant.join('\u0000');
      const exact = groups.filter(
        (grp) => (paths.get(grp.id) ?? []).join('\u0000') === targetKey,
      );
      if (exact.length === 1) return exact[0].id;
    }
    if (!allowLeafFallback) return null;

    for (const variant of variants) {
      const leaf = variant[variant.length - 1];
      const byLeaf = groups.filter(
        (grp) => grp.name.trim().toLowerCase() === leaf,
      );
      if (byLeaf.length === 1) return byLeaf[0].id;
    }
    return null;
  }

  /** Resolves an automated run group by explicit path (e.g. "Authentication/Login"). */
  async resolveAutomatedGroupByPath(
    projectId: string,
    rawPath: string,
    db: Executor = this.db,
  ): Promise<string | null> {
    const segments = this.splitPath(rawPath);
    if (!segments.length) return null;
    const groups = await db
      .select({ id: g.id, parentId: g.parentId, name: g.name })
      .from(g)
      .where(and(eq(g.projectId, projectId), eq(g.kind, 'automated')));
    return this.matchAutomatedSegments(groups, segments, true);
  }

  /** Infers a matching automated run group from a run's linked test case suites (or suiteName fallback). */
  async resolveAutomatedGroupForRun(
    projectId: string,
    runId: string,
    db: Executor = this.db,
  ): Promise<string | null> {
    const groups = await db
      .select({ id: g.id, parentId: g.parentId, name: g.name })
      .from(g)
      .where(and(eq(g.projectId, projectId), eq(g.kind, 'automated')));
    if (!groups.length) return null;

    const rows = await db
      .select({
        suiteId: testCases.suiteId,
        suiteName: testResults.suiteName,
      })
      .from(testResults)
      .leftJoin(testCases, eq(testCases.id, testResults.testCaseId))
      .where(eq(testResults.runId, runId));
    if (!rows.length) return null;

    const suiteRows = await db
      .select({ id: suites.id, parentId: suites.parentId, name: suites.name })
      .from(suites)
      .where(eq(suites.projectId, projectId));
    const suitePaths = this.buildPaths(suiteRows);

    const candidates: string[][] = [];
    for (const row of rows) {
      if (row.suiteId) {
        const sp = suitePaths.get(row.suiteId);
        if (sp?.length) {
          candidates.push(sp);
          continue;
        }
      }
      if (row.suiteName) {
        const sp = this.splitPath(row.suiteName);
        if (sp.length) candidates.push(sp);
      }
    }
    if (!candidates.length) return null;

    const counts = new Map<string, number>();
    for (const segs of candidates) {
      const k = segs.join('\u0000');
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    let topKey = '';
    let topCount = 0;
    for (const [k, n] of counts) {
      if (n > topCount) {
        topKey = k;
        topCount = n;
      }
    }
    if (topCount / candidates.length >= 0.8) {
      const matched = this.matchAutomatedSegments(
        groups,
        topKey.split('\u0000'),
        true,
      );
      if (matched) return matched;
    }

    // If results span multiple child suites under one shared parent folder, try matching that parent folder.
    const rootCounts = new Map<string, number>();
    for (const segs of candidates) {
      const root = segs[0];
      rootCounts.set(root, (rootCounts.get(root) ?? 0) + 1);
    }
    let topRoot = '';
    let topRootCount = 0;
    for (const [root, n] of rootCounts) {
      if (n > topRootCount) {
        topRoot = root;
        topRootCount = n;
      }
    }
    if (topRoot && topRootCount / candidates.length >= 0.8) {
      return this.matchAutomatedSegments(groups, [topRoot], false);
    }
    return null;
  }
}
