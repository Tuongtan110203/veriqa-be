import { Injectable } from '@nestjs/common';
import { and, asc, eq, lte, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  projects,
  testRuns,
  testSchedules,
  users,
  workspaces,
} from '../../../db/schema';

const s = testSchedules;
export type ScheduleRow = typeof s.$inferSelect;
type Insert = typeof s.$inferInsert;

/** The project is in use: not archived, its workspace not suspended. */
const active = sql<boolean>`(${projects.archivedAt} is null and ${workspaces.suspendedAt} is null)`;

@Injectable()
export class TestSchedulesRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  list(projectId: string, db: Executor = this.db) {
    return this.view(db)
      .where(eq(s.projectId, projectId))
      .orderBy(asc(s.createdAt), asc(s.id));
  }

  async find(projectId: string, id: string, db: Executor = this.db) {
    const [row] = await this.view(db).where(
      and(eq(s.projectId, projectId), eq(s.id, id)),
    );
    return row;
  }

  private view(db: Executor) {
    return db
      .select({
        id: s.id,
        name: s.name,
        enabled: s.enabled,
        atTime: s.atTime,
        timezone: s.timezone,
        days: s.days,
        branch: s.branch,
        grep: s.grep,
        nextRunAt: s.nextRunAt,
        lastRunAt: s.lastRunAt,
        lastError: s.lastError,
        updatedBy: users.name,
        lastRun: {
          id: testRuns.id,
          number: testRuns.number,
          status: testRuns.status,
          total: testRuns.total,
          passed: testRuns.passed,
          failed: testRuns.failed,
        },
      })
      .from(s)
      .leftJoin(testRuns, eq(testRuns.id, s.lastRunId))
      .leftJoin(users, eq(users.id, s.updatedBy))
      .$dynamic();
  }

  async count(projectId: string, db: Executor = this.db) {
    return db.$count(s, eq(s.projectId, projectId));
  }

  async insert(values: Insert, db: Executor = this.db) {
    const [row] = await db.insert(s).values(values).returning({ id: s.id });
    return row.id;
  }

  async update(
    projectId: string,
    id: string,
    values: Partial<Insert>,
    db: Executor = this.db,
  ) {
    await db
      .update(s)
      .set(values)
      .where(and(eq(s.projectId, projectId), eq(s.id, id)));
  }

  async delete(projectId: string, id: string, db: Executor = this.db) {
    const rows = await db
      .delete(s)
      .where(and(eq(s.projectId, projectId), eq(s.id, id)))
      .returning({ id: s.id });
    return rows.length > 0;
  }

  /**
   * Takes the schedules that are due and moves each to its next time in the same transaction, so two servers or two
   * ticks never start the same one.
   */
  async claimDue(next: (row: ScheduleRow) => Date) {
    return this.db.transaction(async (tx) => {
      const due = await tx
        .select({ row: s, active })
        .from(s)
        .innerJoin(projects, eq(projects.id, s.projectId))
        .innerJoin(workspaces, eq(workspaces.id, projects.workspaceId))
        .where(and(eq(s.enabled, true), lte(s.nextRunAt, sql`now()`)))
        .orderBy(asc(s.nextRunAt))
        .limit(50)
        .for('update', { of: s, skipLocked: true });
      for (const { row } of due)
        await tx
          .update(s)
          .set({ nextRunAt: next(row).toISOString() })
          .where(eq(s.id, row.id));
      return due;
    });
  }
}
