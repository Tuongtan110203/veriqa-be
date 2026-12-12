import { Injectable } from '@nestjs/common';
import { and, count, desc, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  failureClusters,
  notifications,
  projects,
  testRuns,
  workspaceMembers,
} from '../../../db/schema';
import type { MemberRole } from '../../workspaces/roles';

const n = notifications;

@Injectable()
export class NotificationsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async workspaceOf(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .select({ workspaceId: projects.workspaceId, name: projects.name })
      .from(projects)
      .where(eq(projects.id, projectId));
    return row;
  }

  /** Current members only: nobody outside the workspace is ever told anything about it. */
  members(
    workspaceId: string,
    filter: { userIds?: string[]; roles?: MemberRole[] },
    db: Executor = this.db,
  ) {
    const where: (SQL | undefined)[] = [
      eq(workspaceMembers.workspaceId, workspaceId),
      filter.userIds
        ? inArray(workspaceMembers.userId, filter.userIds)
        : undefined,
      filter.roles ? inArray(workspaceMembers.role, filter.roles) : undefined,
    ];
    return db
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(and(...where));
  }

  async insert(rows: (typeof n.$inferInsert)[], db: Executor = this.db) {
    await db.insert(n).values(rows);
  }

  list(
    workspaceId: string,
    userId: string,
    limit: number,
    db: Executor = this.db,
  ) {
    return db
      .select({
        id: n.id,
        kind: n.kind,
        title: n.title,
        body: n.body,
        href: n.href,
        readAt: n.readAt,
        createdAt: n.createdAt,
      })
      .from(n)
      .where(and(eq(n.workspaceId, workspaceId), eq(n.userId, userId)))
      .orderBy(desc(n.createdAt), desc(n.id))
      .limit(limit);
  }

  async unread(workspaceId: string, userId: string, db: Executor = this.db) {
    const [row] = await db
      .select({ n: count() })
      .from(n)
      .where(
        and(
          eq(n.workspaceId, workspaceId),
          eq(n.userId, userId),
          isNull(n.readAt),
        ),
      );
    return row.n;
  }

  /** Only the caller's own rows; ids of other people are ignored. */
  async markRead(
    workspaceId: string,
    userId: string,
    ids: string[] | undefined,
    db: Executor = this.db,
  ) {
    await db
      .update(n)
      .set({ readAt: new Date().toISOString() })
      .where(
        and(
          eq(n.workspaceId, workspaceId),
          eq(n.userId, userId),
          isNull(n.readAt),
          ids ? inArray(n.id, ids) : undefined,
        ),
      );
  }

  // ── sidebar counts ──
  async runningRuns(workspaceId: string, db: Executor = this.db) {
    const [row] = await db
      .select({ n: count() })
      .from(testRuns)
      .innerJoin(projects, eq(projects.id, testRuns.projectId))
      .where(
        and(
          eq(projects.workspaceId, workspaceId),
          isNull(projects.archivedAt),
          eq(testRuns.status, 'running'),
        ),
      );
    return row.n;
  }

  async newFailures(workspaceId: string, db: Executor = this.db) {
    const [row] = await db
      .select({ n: count() })
      .from(failureClusters)
      .innerJoin(projects, eq(projects.id, failureClusters.projectId))
      .where(
        and(
          eq(projects.workspaceId, workspaceId),
          isNull(projects.archivedAt),
          eq(failureClusters.status, 'new'),
        ),
      );
    return row.n;
  }
}
