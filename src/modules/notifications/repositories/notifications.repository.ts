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
  notificationOnce,
  notificationPreferences,
  notifications,
  projectMembers,
  projects,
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
  /**
   * What is waiting in each sidebar section, over the projects the caller can see
   * (one project when `projectId` is given). One round trip: the FE polls this every 30 s.
   */
  async sidebarCounts(
    workspaceId: string,
    visibleToUserId?: string,
    projectId?: string,
    db: Executor = this.db,
  ): Promise<SidebarCounts> {
    const visible = sql`select p.id from ${projects} p
      where p.workspace_id = ${workspaceId} and p.archived_at is null
      ${projectId ? sql`and p.id = ${projectId}` : sql``}
      ${visibleToUserId ? sql`and not exists (select 1 from ${projectMembers} pm where pm.project_id = p.id and pm.user_id = ${visibleToUserId} and pm.hidden)` : sql``}`;
    const res = await db.execute(sql`with v as (${visible}),
      -- the generator screen opens only the last generation of an analyzed requirement: cases of
      -- earlier ones cannot be decided any more and would keep the number up for ever
      latest_generations as (
        select distinct on (rq.id) j.id from ai_jobs j
        join requirements rq on rq.id::text = j.input ->> 'requirementId'
          and rq.project_id = j.project_id and rq.status = 'analyzed'
        where j.workspace_id = ${workspaceId} and j.kind = 'test_generation'
          and j.project_id in (select id from v)
        order by rq.id, j.created_at desc)
      select
      (select count(*) from test_runs r where r.project_id in (select id from v)
        and r.status in ('queued', 'running'))::int as "runningRuns",
      (select count(*) from failure_clusters c where c.project_id in (select id from v)
        and c.status = 'new')::int as "newFailures",
      (select count(*) from requirements rq where rq.project_id in (select id from v)
        and rq.status in ('pending', 'failed'))::int as "requirementsToAnalyze",
      (select count(*) from test_cases tc where tc.project_id in (select id from v)
        and tc.deleted_at is null and tc.status in ('draft', 'in_review'))::int as "casesToReview",
      (select count(*) from generated_cases g
        join generated_scenarios gs on gs.id = g.scenario_id
        where g.status = 'new' and gs.ai_job_id in (select id from latest_generations))::int as "generatedToReview",
      (select count(*) from scripts sc where sc.project_id in (select id from v)
        and sc.status <> 'approved')::int as "scriptsToReview",
      (select count(*) from bugs b where b.project_id in (select id from v)
        and b.status in ('open', 'in_progress'))::int as "openBugs",
      (select count(*) from pull_requests pr where pr.project_id in (select id from v)
        and pr.state = 'open' and exists (
          select 1 from pr_proposed_tests pt where pt.status = 'proposed' and pt.analysis_id = (
            select a.id from pr_impact_analyses a where a.pull_request_id = pr.id
            order by a.created_at desc limit 1)))::int as "pullRequestsToReview",
      (select count(*) from heal_events h where h.project_id in (select id from v)
        and h.status = 'pending_review')::int as "healsToReview",
      (select count(*) from explorer_findings f
        join explorer_sessions es on es.id = f.session_id
        where es.project_id in (select id from v)
        and f.bug_id is null and f.dismissed_at is null)::int as "openFindings",
      (select count(*) from visual_snapshots vs where vs.project_id in (select id from v)
        and vs.status in ('new', 'changed'))::int as "visualToReview"`);
    return res.rows[0] as unknown as SidebarCounts;
  }
}

/** Sidebar numbers; the FE shows each next to its section. */
export type SidebarCounts = {
  runningRuns: number;
  newFailures: number;
  requirementsToAnalyze: number;
  casesToReview: number;
  generatedToReview: number;
  scriptsToReview: number;
  openBugs: number;
  pullRequestsToReview: number;
  healsToReview: number;
  openFindings: number;
  visualToReview: number;
};
