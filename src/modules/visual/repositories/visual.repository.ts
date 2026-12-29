import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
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
  testResults,
  testRuns,
  visualBaselines,
  visualDiffRegions,
  visualMasks,
  visualSnapshots,
} from '../../../db/schema';
import type { ListSnapshotsQuery, SnapshotFilter } from '../dto/visual.dto';
import type { Region } from '../image';

const s = visualSnapshots;
const UNREVIEWED = ['new', 'changed'] as const;
const RUNS_TO_CHOOSE = 50;

export type SnapshotKey = {
  projectId: string;
  name: string;
  browser: 'chromium' | 'firefox' | 'webkit';
  viewport: string;
};

@Injectable()
export class VisualRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  private columns() {
    return {
      id: s.id,
      projectId: s.projectId,
      runId: s.runId,
      checkId: s.checkId,
      runNumber: testRuns.number,
      resultId: s.resultId,
      testTitle: testResults.title,
      name: s.name,
      browser: s.browser,
      viewport: s.viewport,
      device: s.device,
      status: s.status,
      diffRatio: s.diffRatio,
      hasBaseline: sql<boolean>`${s.baselineId} is not null`,
      hasDiff: sql<boolean>`${s.diffStorageKey} is not null`,
      verdict: s.verdict,
      createdAt: s.createdAt,
      reviewedAt: s.reviewedAt,
    };
  }

  private status(filter: SnapshotFilter) {
    if (filter === 'all') return undefined;
    return filter === 'review'
      ? inArray(s.status, [...UNREVIEWED])
      : eq(s.status, filter);
  }

  /** Everything but the status. */
  private matching(projectId: string, q: ListSnapshotsQuery) {
    const w: (SQL | undefined)[] = [eq(s.projectId, projectId)];
    if (q.source) w.push(isNotNull(q.source === 'ci' ? s.runId : s.checkId));
    if (q.runId) w.push(eq(s.runId, q.runId));
    if (q.browser) w.push(eq(s.browser, q.browser));
    if (q.viewport) w.push(eq(s.viewport, q.viewport));
    if (q.q) {
      const like = `%${q.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      const run = /^#?(\d{1,9})$/.exec(q.q)?.[1];
      w.push(
        or(
          ilike(s.name, like),
          ilike(testResults.title, like),
          run ? eq(testRuns.number, Number(run)) : undefined,
        ),
      );
    }
    return and(...w);
  }

  private order(sort: ListSnapshotsQuery['sort']) {
    const newest = [desc(s.createdAt), asc(s.name), asc(s.id)];
    if (sort === 'name') return [sql`lower(${s.name})`, ...newest];
    if (sort === 'difference') return [desc(s.diffRatio), ...newest];
    return newest;
  }

  async list(
    projectId: string,
    q: ListSnapshotsQuery,
    page: { page: number; pageSize: number },
    db: Executor = this.db,
  ) {
    const matching = this.matching(projectId, q);
    const [items, byStatus, [{ pending }]] = await Promise.all([
      db
        .select(this.columns())
        .from(s)
        .leftJoin(testRuns, eq(testRuns.id, s.runId))
        .leftJoin(testResults, eq(testResults.id, s.resultId))
        .where(and(matching, this.status(q.filter ?? 'review')))
        .orderBy(...this.order(q.sort))
        .limit(page.pageSize)
        .offset((page.page - 1) * page.pageSize),
      db
        .select({ status: s.status, n: sql<number>`count(*)::int` })
        .from(s)
        .leftJoin(testRuns, eq(testRuns.id, s.runId))
        .leftJoin(testResults, eq(testResults.id, s.resultId))
        .where(matching)
        .groupBy(s.status),
      db
        .select({ pending: sql<number>`count(*)::int` })
        .from(s)
        .where(and(eq(s.projectId, projectId), this.status('review'))),
    ]);
    const of = (...statuses: string[]) =>
      byStatus
        .filter((r) => statuses.includes(r.status))
        .reduce((n, r) => n + r.n, 0);
    const counts: Record<SnapshotFilter, number> = {
      review: of(...UNREVIEWED),
      all: byStatus.reduce((n, r) => n + r.n, 0),
      approved: of('approved'),
      rejected: of('rejected'),
      passed: of('passed'),
    };
    return { items, counts, pending };
  }

  /** What the project's screenshots can be filtered by. */
  async options(projectId: string, db: Executor = this.db) {
    const mine = eq(s.projectId, projectId);
    const [runs, kinds] = await Promise.all([
      db
        .select({
          id: testRuns.id,
          number: testRuns.number,
          name: testRuns.name,
          kind: testRuns.kind,
          build: testRuns.build,
          startedAt: testRuns.startedAt,
          createdAt: testRuns.createdAt,
          screenshots: sql<number>`count(*)::int`,
        })
        .from(s)
        .innerJoin(testRuns, eq(testRuns.id, s.runId))
        .where(mine)
        .groupBy(testRuns.id)
        .orderBy(desc(testRuns.createdAt))
        .limit(RUNS_TO_CHOOSE),
      db
        .selectDistinct({
          browser: s.browser,
          viewport: s.viewport,
          website: sql<boolean>`${s.checkId} is not null`,
        })
        .from(s)
        .where(mine),
    ]);
    return {
      runs,
      browsers: [...new Set(kinds.map((k) => k.browser))].sort(),
      viewports: [...new Set(kinds.map((k) => k.viewport))].sort(
        (a, b) => Number(a) - Number(b),
      ),
      hasWebsite: kinds.some((k) => k.website),
    };
  }

  /** Screenshots of a CI run that no longer look like their approved baseline. */
  async changedOfRun(runId: string, db: Executor = this.db) {
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(visualSnapshots)
      .where(
        and(
          eq(visualSnapshots.runId, runId),
          eq(visualSnapshots.status, 'changed'),
        ),
      );
    return row?.n ?? 0;
  }

  async find(projectId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        ...this.columns(),
        storageKey: s.storageKey,
        diffStorageKey: s.diffStorageKey,
        baselineKey: visualBaselines.storageKey,
        threshold: s.threshold,
      })
      .from(s)
      .leftJoin(testRuns, eq(testRuns.id, s.runId))
      .leftJoin(testResults, eq(testResults.id, s.resultId))
      .leftJoin(visualBaselines, eq(visualBaselines.id, s.baselineId))
      .where(and(eq(s.projectId, projectId), eq(s.id, id)))
      .limit(1);
    return row;
  }

  async browserOf(resultId: string, db: Executor = this.db) {
    const [row] = await db
      .select({ browser: testResults.browser })
      .from(testResults)
      .where(eq(testResults.id, resultId))
      .limit(1);
    return row?.browser ?? null;
  }

  async currentBaseline(k: SnapshotKey, db: Executor = this.db) {
    const b = visualBaselines;
    const [row] = await db
      .select()
      .from(b)
      .where(
        and(
          eq(b.projectId, k.projectId),
          eq(b.name, k.name),
          eq(b.browser, k.browser),
          eq(b.viewport, k.viewport),
          eq(b.isCurrent, true),
        ),
      )
      .limit(1);
    return row;
  }

  /** Makes this image the one later runs are compared with. */
  async setBaseline(
    k: SnapshotKey & { device: 'desktop' | 'mobile'; storageKey: string },
    userId: string,
    db: Executor = this.db,
  ) {
    const b = visualBaselines;
    await db
      .update(b)
      .set({ isCurrent: false })
      .where(
        and(
          eq(b.projectId, k.projectId),
          eq(b.name, k.name),
          eq(b.browser, k.browser),
          eq(b.viewport, k.viewport),
        ),
      );
    await db.insert(b).values({ ...k, approvedBy: userId });
  }

  /** Drops earlier unreviewed screenshots of the same page: only the newest one needs a person. */
  async deleteUnreviewed(k: SnapshotKey, db: Executor = this.db) {
    return db
      .delete(s)
      .where(
        and(
          eq(s.projectId, k.projectId),
          eq(s.name, k.name),
          eq(s.browser, k.browser),
          eq(s.viewport, k.viewport),
          inArray(s.status, [...UNREVIEWED]),
        ),
      )
      .returning({ key: s.storageKey, diffKey: s.diffStorageKey });
  }

  async insert(
    values: typeof visualSnapshots.$inferInsert,
    db: Executor = this.db,
  ) {
    const [row] = await db.insert(s).values(values).returning({ id: s.id });
    return row.id;
  }

  async update(
    id: string,
    values: Partial<typeof visualSnapshots.$inferInsert>,
    db: Executor = this.db,
  ) {
    await db.update(s).set(values).where(eq(s.id, id));
  }

  // ── changed areas ──

  regions(snapshotId: string, db: Executor = this.db) {
    return db
      .select()
      .from(visualDiffRegions)
      .where(eq(visualDiffRegions.snapshotId, snapshotId))
      .orderBy(sql`length(${visualDiffRegions.code})`, visualDiffRegions.code);
  }

  async replaceRegions(
    snapshotId: string,
    regions: Region[],
    db: Executor = this.db,
  ) {
    await db
      .delete(visualDiffRegions)
      .where(eq(visualDiffRegions.snapshotId, snapshotId));
    if (regions.length)
      await db.insert(visualDiffRegions).values(
        regions.map(({ move, ...r }, i) => ({
          ...r,
          moveX: move?.x ?? null,
          moveY: move?.y ?? null,
          snapshotId,
          code: `R${i + 1}`,
        })),
      );
  }

  async classifyRegion(
    snapshotId: string,
    code: string,
    values: Partial<typeof visualDiffRegions.$inferInsert>,
    db: Executor = this.db,
  ) {
    await db
      .update(visualDiffRegions)
      .set(values)
      .where(
        and(
          eq(visualDiffRegions.snapshotId, snapshotId),
          eq(visualDiffRegions.code, code),
        ),
      );
  }

  // ── ignored areas ──

  masks(projectId: string, name: string, db: Executor = this.db) {
    const m = visualMasks;
    return db
      .select({ id: m.id, x: m.x, y: m.y, w: m.w, h: m.h, reason: m.reason })
      .from(m)
      .where(and(eq(m.projectId, projectId), eq(m.name, name)))
      .orderBy(asc(m.createdAt));
  }

  async addMask(
    values: typeof visualMasks.$inferInsert,
    db: Executor = this.db,
  ) {
    await db.insert(visualMasks).values(values);
  }

  async deleteMask(
    projectId: string,
    name: string,
    id: string,
    db: Executor = this.db,
  ) {
    const m = visualMasks;
    const rows = await db
      .delete(m)
      .where(and(eq(m.projectId, projectId), eq(m.name, name), eq(m.id, id)))
      .returning({ id: m.id });
    return rows.length > 0;
  }
}
