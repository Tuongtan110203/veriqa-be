import { Injectable } from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNull,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  failureClusters,
  notificationOnce,
  notificationPreferences,
  notifications,
  projectMembers,
  projects,
  testRuns,
  users,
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

  /** Current members only: nobody outside the workspace (or hidden from the project) is told. */
  members(
    workspaceId: string,
    filter: { userIds?: string[]; roles?: MemberRole[]; projectId?: string },
    db: Executor = this.db,
  ) {
    const where: (SQL | undefined)[] = [
      eq(workspaceMembers.workspaceId, workspaceId),
      filter.userIds
        ? inArray(workspaceMembers.userId, filter.userIds)
        : undefined,
      filter.roles ? inArray(workspaceMembers.role, filter.roles) : undefined,
      filter.projectId
        ? sql`not (${workspaceMembers.role} not in ('owner', 'admin') and exists (select 1 from ${projectMembers} pm where pm.project_id = ${filter.projectId} and pm.user_id = ${workspaceMembers.userId} and pm.hidden))`
        : undefined,
    ];
    return db
      .select({ userId: workspaceMembers.userId, email: users.email })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(and(...where));
  }

  /** Records that `key` was sent to the workspace; false when it already was. */
  async claimOnce(workspaceId: string, key: string, db: Executor = this.db) {
    const rows = await db
      .insert(notificationOnce)
      .values({ workspaceId, key })
      .onConflictDoNothing()
      .returning({ key: notificationOnce.key });
    return rows.length > 0;
  }

  async insert(rows: (typeof n.$inferInsert)[], db: Executor = this.db) {
    await db.insert(n).values(rows);
  }

  async isProjectVisible(
    workspaceId: string,
    projectId: string,
    visibleToUserId?: string,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.id, projectId),
          eq(projects.workspaceId, workspaceId),
          visibleToUserId
            ? sql`not exists (select 1 from ${projectMembers} pm where pm.project_id = ${projects.id} and pm.user_id = ${visibleToUserId} and pm.hidden)`
            : undefined,
        ),
      )
      .limit(1);
    return !!row;
  }

  private scopeWhere(
    workspaceId: string,
    userId: string,
    filter: { projectId?: string; visibleToUserId?: string },
  ) {
    const scope = filter.projectId
      ? or(eq(n.projectId, filter.projectId), isNull(n.projectId))
      : filter.visibleToUserId
        ? sql`(${n.projectId} is null or not exists (select 1 from ${projectMembers} pm where pm.project_id = ${n.projectId} and pm.user_id = ${filter.visibleToUserId} and pm.hidden))`
        : undefined;
    return and(eq(n.workspaceId, workspaceId), eq(n.userId, userId), scope);
  }

  list(
    workspaceId: string,
    userId: string,
    limit: number,
    filter: { projectId?: string; visibleToUserId?: string } = {},
    db: Executor = this.db,
  ) {
    return db
      .select({
        id: n.id,
        projectId: n.projectId,
        kind: n.kind,
        title: n.title,
        body: n.body,
        href: n.href,
        readAt: n.readAt,
        createdAt: n.createdAt,
      })
      .from(n)
      .where(this.scopeWhere(workspaceId, userId, filter))
      .orderBy(desc(n.createdAt), desc(n.id))
      .limit(limit);
  }

  async unread(
    workspaceId: string,
    userId: string,
    filter: { projectId?: string; visibleToUserId?: string } = {},
    db: Executor = this.db,
  ) {
    const [row] = await db
      .select({ n: count() })
      .from(n)
      .where(
        and(this.scopeWhere(workspaceId, userId, filter), isNull(n.readAt)),
      );
    return row.n;
  }

  /** Only the caller's own rows; ids of other people are ignored. */
  async markRead(
    workspaceId: string,
    userId: string,
    ids: string[] | undefined,
    filter: { projectId?: string; visibleToUserId?: string } = {},
    db: Executor = this.db,
  ) {
    await db
      .update(n)
      .set({ readAt: new Date().toISOString() })
      .where(
        and(
          this.scopeWhere(workspaceId, userId, filter),
          isNull(n.readAt),
          ids ? inArray(n.id, ids) : undefined,
        ),
      );
  }

  // ── preferences ──
  preferences(
    workspaceId: string,
    userIds: string[],
    event?: string,
    db: Executor = this.db,
  ) {
    const p = notificationPreferences;
    return db
      .select()
      .from(p)
      .where(
        and(
          eq(p.workspaceId, workspaceId),
          inArray(p.userId, userIds),
          event ? eq(p.event, event) : undefined,
        ),
      );
  }

  async savePreferences(
    rows: (typeof notificationPreferences.$inferInsert)[],
    db: Executor = this.db,
  ) {
    const p = notificationPreferences;
    await db
      .insert(p)
      .values(rows)
      .onConflictDoUpdate({
        target: [p.userId, p.workspaceId, p.event, p.channel],
        set: { enabled: sql`excluded.enabled` },
      });
  }

  // ── sidebar counts ──
  async runningRuns(
    workspaceId: string,
    visibleToUserId?: string,
    projectId?: string,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .select({ n: count() })
      .from(testRuns)
      .innerJoin(projects, eq(projects.id, testRuns.projectId))
      .where(
        and(
          eq(projects.workspaceId, workspaceId),
          isNull(projects.archivedAt),
          eq(testRuns.status, 'running'),
          projectId ? eq(testRuns.projectId, projectId) : undefined,
          visibleToUserId
            ? sql`not exists (select 1 from ${projectMembers} pm where pm.project_id = ${projects.id} and pm.user_id = ${visibleToUserId} and pm.hidden)`
            : undefined,
        ),
      );
    return row.n;
  }

  async newFailures(
    workspaceId: string,
    visibleToUserId?: string,
    projectId?: string,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .select({ n: count() })
      .from(failureClusters)
      .innerJoin(projects, eq(projects.id, failureClusters.projectId))
      .where(
        and(
          eq(projects.workspaceId, workspaceId),
          isNull(projects.archivedAt),
          eq(failureClusters.status, 'new'),
          projectId ? eq(failureClusters.projectId, projectId) : undefined,
          visibleToUserId
            ? sql`not exists (select 1 from ${projectMembers} pm where pm.project_id = ${projects.id} and pm.user_id = ${visibleToUserId} and pm.hidden)`
            : undefined,
        ),
      );
    return row.n;
  }
}
