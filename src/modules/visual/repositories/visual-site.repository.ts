import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  visualChecks,
  visualSiteLogin,
  visualSnapshots,
  visualTargets,
  projects,
  visualSchedules,
  workspaceMembers,
} from '../../../db/schema';
import { effectiveRole } from '../../projects/effective-role';

const t = visualTargets;
const c = visualChecks;

@Injectable()
export class VisualSiteRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  // ── sign-in ──

  async login(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(visualSiteLogin)
      .where(eq(visualSiteLogin.projectId, projectId))
      .limit(1);
    return row;
  }

  async saveLogin(
    values: typeof visualSiteLogin.$inferInsert,
    db: Executor = this.db,
  ) {
    await db
      .insert(visualSiteLogin)
      .values(values)
      .onConflictDoUpdate({
        target: visualSiteLogin.projectId,
        set: { ...values, updatedAt: sql`now()` },
      });
  }

  async deleteLogin(projectId: string, db: Executor = this.db) {
    await db
      .delete(visualSiteLogin)
      .where(eq(visualSiteLogin.projectId, projectId));
  }

  // ── pages ──

  targets(projectId: string, db: Executor = this.db) {
    return db
      .select()
      .from(t)
      .where(eq(t.projectId, projectId))
      .orderBy(asc(t.position), asc(t.createdAt));
  }

  async target(projectId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(t)
      .where(and(eq(t.projectId, projectId), eq(t.id, id)))
      .limit(1);
    return row;
  }

  async countTargets(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(t)
      .where(eq(t.projectId, projectId));
    return row.n;
  }

  async nameTaken(
    projectId: string,
    name: string,
    exceptId?: string,
    db: Executor = this.db,
  ) {
    const rows = await db
      .select({ id: t.id })
      .from(t)
      .where(and(eq(t.projectId, projectId), eq(t.name, name)));
    return rows.some((r) => r.id !== exceptId);
  }

  async addTarget(
    values: typeof visualTargets.$inferInsert,
    db: Executor = this.db,
  ) {
    const [row] = await db.insert(t).values(values).returning({ id: t.id });
    return row.id;
  }

  async updateTarget(
    id: string,
    values: Partial<typeof visualTargets.$inferInsert>,
    db: Executor = this.db,
  ) {
    await db.update(t).set(values).where(eq(t.id, id));
  }

  async deleteTarget(id: string, db: Executor = this.db) {
    await db.delete(t).where(eq(t.id, id));
  }

  // ── checks ──

  async createCheck(
    values: typeof visualChecks.$inferInsert,
    db: Executor = this.db,
  ) {
    const [row] = await db.insert(c).values(values).returning({ id: c.id });
    return row.id;
  }

  async updateCheck(
    id: string,
    values: Partial<typeof visualChecks.$inferInsert>,
    db: Executor = this.db,
  ) {
    await db.update(c).set(values).where(eq(c.id, id));
  }

  async check(projectId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(c)
      .where(and(eq(c.projectId, projectId), eq(c.id, id)))
      .limit(1);
    return row;
  }

  async latestChecks(projectId: string, limit: number, db: Executor = this.db) {
    return db
      .select()
      .from(c)
      .where(eq(c.projectId, projectId))
      .orderBy(desc(c.startedAt))
      .limit(limit);
  }

  /** A check still running (older ones are taken as dead: the server may have restarted). */
  async runningCheck(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .select({ id: c.id })
      .from(c)
      .where(
        and(
          eq(c.projectId, projectId),
          eq(c.status, 'running'),
          gte(c.startedAt, new Date(Date.now() - 10 * 60_000).toISOString()),
        ),
      )
      .limit(1);
    return row;
  }

  async failStale(db: Executor = this.db) {
    const rows = await db
      .update(c)
      .set({
        status: 'failed',
        error: 'Interrupted because the server restarted. Run it again.',
        finishedAt: sql`now()`,
      })
      .where(eq(c.status, 'running'))
      .returning({ id: c.id });
    return rows.length;
  }

  /** How each screenshot of a check came out. */
  async outcomes(checkId: string, db: Executor = this.db) {
    const rows = await db
      .select({
        status: visualSnapshots.status,
        n: sql<number>`count(*)::int`,
      })
      .from(visualSnapshots)
      .where(eq(visualSnapshots.checkId, checkId))
      .groupBy(visualSnapshots.status);
    const out = { new: 0, changed: 0, passed: 0, approved: 0, rejected: 0 };
    for (const r of rows) out[r.status] = r.n;
    return out;
  }

  /** New screenshots of a check that wait for a first approval. */
  newOfCheck(checkId: string, db: Executor = this.db) {
    return db
      .select({ id: visualSnapshots.id })
      .from(visualSnapshots)
      .where(
        and(
          eq(visualSnapshots.checkId, checkId),
          eq(visualSnapshots.status, 'new'),
        ),
      );
  }

  /** Pages of a check that no longer look like their approved screenshot. */
  async changedOfCheck(checkId: string, db: Executor = this.db) {
    const rows = await db
      .select({ id: visualSnapshots.id })
      .from(visualSnapshots)
      .where(
        and(
          eq(visualSnapshots.checkId, checkId),
          eq(visualSnapshots.status, 'changed'),
        ),
      );
    return rows.length;
  }

  // ── schedule ──
  async schedule(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(visualSchedules)
      .where(eq(visualSchedules.projectId, projectId));
    return row;
  }

  async saveSchedule(
    projectId: string,
    everyHours: number,
    userId: string,
    db: Executor = this.db,
  ) {
    const values = {
      everyHours,
      updatedBy: userId,
      nextRunAt: new Date(Date.now() + everyHours * 3_600_000).toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await db
      .insert(visualSchedules)
      .values({ projectId, ...values })
      .onConflictDoUpdate({ target: visualSchedules.projectId, set: values });
  }

  async deleteSchedule(projectId: string, db: Executor = this.db) {
    await db
      .delete(visualSchedules)
      .where(eq(visualSchedules.projectId, projectId));
  }

  /** Takes what is due and moves each to its next time in one statement. */
  async claimDueSchedules(db: Executor = this.db) {
    return db
      .update(visualSchedules)
      .set({
        nextRunAt: sql`now() + make_interval(hours => ${visualSchedules.everyHours})`,
      })
      .where(sql`${visualSchedules.nextRunAt} <= now()`)
      .returning({
        projectId: visualSchedules.projectId,
        userId: visualSchedules.updatedBy,
      });
  }

  async scheduleOwner(
    projectId: string,
    userId: string | null,
    db: Executor = this.db,
  ) {
    if (!userId) return undefined;
    const [row] = await db
      .select({
        workspaceId: workspaceMembers.workspaceId,
        userId: workspaceMembers.userId,
        role: effectiveRole,
      })
      .from(projects)
      .innerJoin(
        workspaceMembers,
        eq(workspaceMembers.workspaceId, projects.workspaceId),
      )
      .where(
        sql`${projects.id} = ${projectId} and ${workspaceMembers.userId} = ${userId} and ${projects.archivedAt} is null`,
      );
    return row;
  }
}
