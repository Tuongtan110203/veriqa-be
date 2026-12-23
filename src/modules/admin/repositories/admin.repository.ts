import { Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';

type Row = Record<string, unknown>;
export type Page = { page: number; pageSize: number };

/** The activity log counts its lines up to this many; past it the total reads "10,000+". */
export const ACTIVITY_COUNT_CAP = 10_000;

const offset = (p: Page) => (p.page - 1) * p.pageSize;
const like = (q: string) => `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;

/** Everything the admin site reads across workspaces: only here, never in the product's repositories. */
@Injectable()
export class AdminRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  private async rows<T = Row>(q: SQL, db: Executor = this.db): Promise<T[]> {
    return (await db.execute(q)).rows as T[];
  }

  private async page<T = Row>(base: SQL, order: SQL, p: Page) {
    const [items, total] = await Promise.all([
      this.rows<T>(
        sql`${base} ${order} limit ${p.pageSize} offset ${offset(p)}`,
      ),
      this.rows<{ n: number }>(
        sql`select count(*)::int as n from (${base}) as counted`,
      ),
    ]);
    return { items, total: total[0]?.n ?? 0 };
  }

  // ── overview ──

  async totals() {
    const [row] = await this.rows(sql`
      select
        (select count(*)::int from users) as users,
        (select count(*)::int from users where created_at > now() - interval '7 days') as "usersNew7d",
        (select count(*)::int from users where last_seen_at > now() - interval '5 minutes') as "usersSignedIn",
        (select count(*)::int from users where locked_at is not null) as "usersLocked",
        (select count(*)::int from workspaces) as workspaces,
        (select count(*)::int from workspaces where suspended_at is not null) as "workspacesSuspended",
        (select count(*)::int from workspaces where plan <> 'free') as "workspacesPaid",
        (select count(*)::int from projects) as projects,
        (select count(*)::int from test_cases where deleted_at is null) as "testCases",
        (select count(*)::int from test_runs) as runs,
        (select count(*)::int from bugs) as bugs,
        (select count(*)::int from pull_requests) as "pullRequests",
        (select count(*)::int from bugs where status in ('open', 'in_progress')) as "bugsOpen",
        (select count(*)::int from test_cases where deleted_at is null and automated) as "testCasesAutomated",
        (select count(*)::int from users where mfa_enabled_at is not null and is_platform_admin) as "adminsWithMfa",
        (select count(*)::int from users where is_platform_admin) as admins,
        (select coalesce(sum(amount_vnd), 0)::bigint from billing_orders where status = 'paid') as "revenueAllVnd",
        (select count(*)::int from billing_orders where status = 'pending') as "ordersPending",
        (select coalesce(sum(cost_usd), 0)::float from ai_jobs where created_at > date_trunc('month', now())) as "aiCostMonthUsd",
        (select count(*)::int from ai_jobs where created_at > now() - interval '1 day') as "aiJobs24h",
        (select count(*)::int from ai_jobs where status = 'failed' and created_at > now() - interval '1 day') as "aiFailed24h",
        (select coalesce(sum(amount_vnd), 0)::bigint from billing_orders where status = 'paid' and paid_at > date_trunc('month', now())) as "revenueMonthVnd"`);
    return row;
  }

  /** Workspaces on a paid plan right now (not a trial, not past its end), by plan and billing cycle. */
  paying() {
    return this.rows<{ plan: string; cycle: string; n: number }>(sql`
      select plan, coalesce(plan_cycle, 'monthly') as cycle, count(*)::int as n from workspaces
      where plan <> 'free' and coalesce(plan_cycle, '') <> 'trial'
        and (plan_expires_at is null or plan_expires_at > now()) and suspended_at is null
      group by 1, 2`);
  }

  /** What needs an admin now: people waiting, orders not paid, errors today, plans about to end. */
  async attention() {
    const [row] = await this.rows<{
      supportWaiting: number;
      supportReplied: number;
      ordersPending: number;
      serverErrors24h: number;
      otherErrors24h: number;
      plansEnding7d: number;
      trials: number;
    }>(sql`
      select
        (select count(*)::int from assistant_conversations where support_status = 'waiting') as "supportWaiting",
        (select count(*)::int from assistant_conversations c where c.support_status = 'active' and (
          select m.role::text from assistant_messages m where m.conversation_id = c.id order by m.created_at desc limit 1) = 'user') as "supportReplied",
        (select count(*)::int from billing_orders where status = 'pending') as "ordersPending",
        (select count(*)::int from system_events where kind = 'http' and created_at > now() - interval '1 day') as "serverErrors24h",
        (select count(*)::int from system_events where kind <> 'http' and created_at > now() - interval '1 day') as "otherErrors24h",
        (select count(*)::int from workspaces where plan <> 'free' and plan_expires_at between now() and now() + interval '7 days') as "plansEnding7d",
        (select count(*)::int from workspaces where plan_cycle = 'trial' and plan_expires_at > now()) as trials`);
    return row;
  }

  /** One row per day of the window, empty days included. */
  daily(days: number) {
    return this.rows(sql`
      with d as (
        select generate_series(current_date - (${days - 1})::int, current_date, interval '1 day')::date as day)
      select d.day::text as day,
        (select count(*)::int from users u where u.created_at::date = d.day) as "signUps",
        (select count(*)::int from workspaces w where w.created_at::date = d.day) as workspaces,
        (select count(*)::int from projects p where p.created_at::date = d.day) as projects,
        (select count(distinct a.actor_user_id)::int from audit_log a where a.created_at::date = d.day and a.actor_type = 'user') as "activeUsers",
        (select count(*)::int from test_runs r where r.created_at::date = d.day) as runs,
        (select count(*)::int from test_runs r where r.created_at::date = d.day and r.kind = 'manual') as "manualRuns",
        (select count(*)::int from test_runs r where r.created_at::date = d.day and r.kind = 'automated') as "ciRuns",
        (select coalesce(sum(r.passed), 0)::int from test_runs r where r.created_at::date = d.day) as passed,
        (select coalesce(sum(r.failed), 0)::int from test_runs r where r.created_at::date = d.day) as failed,
        (select count(*)::int from test_cases c where c.created_at::date = d.day) as "testCases",
        (select count(*)::int from bugs b where b.created_at::date = d.day) as bugs,
        (select count(*)::int from pull_requests pr where pr.created_at::date = d.day) as "pullRequests",
        (select count(*)::int from ai_jobs j where j.created_at::date = d.day) as "aiJobs",
        (select count(*)::int from ai_jobs j where j.created_at::date = d.day and j.status = 'failed') as "aiFailed",
        (select coalesce(sum(j.cost_usd), 0)::float from ai_jobs j where j.created_at::date = d.day) as "aiCostUsd",
        (select coalesce(sum(o.amount_vnd), 0)::float from billing_orders o where o.status = 'paid' and o.paid_at::date = d.day) as "revenueVnd"
      from d order by d.day`);
  }

  /** How things split up over the window (and, for plans and accounts, right now). */
  async breakdowns(days: number) {
    const since = sql`now() - (${days} || ' days')::interval`;
    const group = (q: SQL) => this.rows<{ key: string; value: number }>(q);
    const [
      plans,
      runStatus,
      runKind,
      bugSeverity,
      bugStatus,
      aiByModel,
      aiByKind,
      accounts,
      automation,
      topWorkspaces,
    ] = await Promise.all([
      group(
        sql`select plan::text as key, count(*)::int as value from workspaces group by 1 order by 2 desc`,
      ),
      group(
        sql`select status::text as key, count(*)::int as value from test_runs where created_at > ${since} group by 1 order by 2 desc`,
      ),
      group(
        sql`select kind::text as key, count(*)::int as value from test_runs where created_at > ${since} group by 1 order by 2 desc`,
      ),
      group(
        sql`select severity::text as key, count(*)::int as value from bugs where created_at > ${since} group by 1 order by 2 desc`,
      ),
      group(
        sql`select status::text as key, count(*)::int as value from bugs group by 1 order by 2 desc`,
      ),
      group(
        sql`select coalesce(model, '—') as key, coalesce(sum(cost_usd), 0)::float as value from ai_jobs where created_at > ${since} group by 1 order by 2 desc limit 6`,
      ),
      group(
        sql`select kind::text as key, count(*)::int as value from ai_jobs where created_at > ${since} group by 1 order by 2 desc`,
      ),
      group(sql`
          select key, value from (
            select 'active' as key, count(*)::int as value from users where locked_at is null and email_verified_at is not null
            union all select 'unverified', count(*)::int from users where email_verified_at is null
            union all select 'locked', count(*)::int from users where locked_at is not null
          ) x where value > 0`),
      group(sql`
          select case when automated then 'automated' else 'manual' end as key, count(*)::int as value
          from test_cases where deleted_at is null group by 1`),
      this.rows(sql`
          select w.id, w.name, w.plan,
            (select count(*)::int from test_runs r join projects p on p.id = r.project_id
              where p.workspace_id = w.id and r.created_at > ${since}) as runs,
            (select count(*)::int from workspace_members m where m.workspace_id = w.id) as members,
            (select coalesce(sum(j.cost_usd), 0)::float from ai_jobs j where j.workspace_id = w.id and j.created_at > ${since}) as "aiCostUsd"
          from workspaces w
          order by runs desc, "aiCostUsd" desc limit 6`),
    ]);
    return {
      plans,
      runStatus,
      runKind,
      bugSeverity,
      bugStatus,
      aiByModel,
      aiByKind,
      accounts,
      automation,
      topWorkspaces,
    };
  }

  // ── users ──

  users(q: string, status: string, p: Page) {
    const base = sql`
      select u.id, u.email, u.name, u.avatar_url as "avatarUrl", u.created_at as "createdAt",
        u.email_verified_at as "emailVerifiedAt", u.locked_at as "lockedAt", u.is_platform_admin as "isAdmin",
        (select count(*)::int from workspace_members m where m.user_id = u.id) as workspaces,
        u.last_sign_in_at as "lastSignInAt", u.last_seen_at as "lastSeenAt"
      from users u
      where (${q} = '' or u.email ilike ${like(q)} or u.name ilike ${like(q)})
        and (${status} = '' or (${status} = 'locked' and u.locked_at is not null)
          or (${status} = 'admin' and u.is_platform_admin)
          or (${status} = 'unverified' and u.email_verified_at is null))`;
    return this.page(base, sql`order by u.created_at desc`, p);
  }

  async user(id: string) {
    const [user] = await this.rows(sql`
      select u.id, u.email, u.name, u.avatar_url as "avatarUrl", u.created_at as "createdAt",
        u.email_verified_at as "emailVerifiedAt", u.locked_at as "lockedAt", u.locked_reason as "lockedReason",
        u.is_platform_admin as "isAdmin", u.mfa_enabled_at as "mfaEnabledAt",
        cardinality(u.mfa_recovery_hashes) as "recoveryCodesLeft", u.locale, u.timezone, u.password_hash is not null as "hasPassword",
        (select count(*)::int from sessions s where s.user_id = u.id and s.expires > now() and s.kind = 'app') as "activeSessions",
        u.last_sign_in_at as "lastSignInAt", u.last_seen_at as "lastSeenAt",
        (select coalesce(json_agg(a.provider), '[]'::json) from accounts a where a.user_id = u.id) as providers
      from users u where u.id = ${id}`);
    if (!user) return null;
    const workspaces = await this.rows(sql`
      select w.id, w.name, w.slug, w.plan, w.suspended_at as "suspendedAt", m.role, m.joined_at as "joinedAt",
        (select count(*)::int from workspace_members o where o.workspace_id = w.id) as members
      from workspace_members m join workspaces w on w.id = m.workspace_id
      where m.user_id = ${id} order by m.joined_at`);
    return { ...user, workspaces };
  }

  async userBrief(id: string) {
    const [row] = await this.rows<{
      id: string;
      email: string;
      name: string;
      isAdmin: boolean;
      lockedAt: string | null;
    }>(
      sql`select id, email, name, is_platform_admin as "isAdmin", locked_at as "lockedAt" from users where id = ${id}`,
    );
    return row;
  }

  // ── two-step sign-in ──

  async mfa(userId: string) {
    const [row] = await this.rows<{
      secret: string | null;
      enabledAt: string | null;
      lastStep: string | null;
      recovery: string[];
    }>(sql`
      select mfa_secret_encrypted as secret, mfa_enabled_at as "enabledAt", mfa_last_step as "lastStep",
        mfa_recovery_hashes as recovery
      from users where id = ${userId}`);
    return (
      row && {
        ...row,
        lastStep: row.lastStep === null ? null : Number(row.lastStep),
      }
    );
  }

  async enableMfa(
    userId: string,
    secret: string,
    step: number,
    recovery: string[],
  ) {
    await this.db.execute(sql`
      update users set mfa_secret_encrypted = ${secret}, mfa_enabled_at = now(), mfa_last_step = ${step},
        mfa_recovery_hashes = array[${sql.join(
          recovery.map((h) => sql`${h}`),
          sql`, `,
        )}]::text[]
      where id = ${userId}`);
  }

  async acceptStep(userId: string, step: number) {
    await this.db.execute(
      sql`update users set mfa_last_step = ${step} where id = ${userId}`,
    );
  }

  /** Uses one recovery code: true only if it was still unused (removed in the same statement). */
  async spendRecovery(userId: string, hash: string) {
    const res = await this.db.execute(sql`
      update users set mfa_recovery_hashes = array_remove(mfa_recovery_hashes, ${hash})
      where id = ${userId} and ${hash} = any(mfa_recovery_hashes)`);
    return (res.rowCount ?? 0) > 0;
  }

  async resetMfa(userId: string) {
    await this.db.execute(sql`
      update users set mfa_secret_encrypted = null, mfa_enabled_at = null, mfa_last_step = null,
        mfa_recovery_hashes = '{}'
      where id = ${userId}`);
  }

  async setLocked(id: string, reason: string | null) {
    await this.db.execute(
      reason === null
        ? sql`update users set locked_at = null, locked_reason = null where id = ${id}`
        : sql`update users set locked_at = now(), locked_reason = ${reason} where id = ${id}`,
    );
  }

  async setAdmin(id: string, isAdmin: boolean) {
    await this.db.execute(
      sql`update users set is_platform_admin = ${isAdmin} where id = ${id}`,
    );
  }

  async adminCount() {
    const [row] = await this.rows<{ n: number }>(
      sql`select count(*)::int as n from users where is_platform_admin and locked_at is null`,
    );
    return row?.n ?? 0;
  }

  /** The first admins, from the server's configuration: only ever adds the flag, never removes it. */
  async grantByEmail(emails: string[]) {
    if (!emails.length) return;
    await this.db.execute(sql`
      update users set is_platform_admin = true
      where lower(email) in (${sql.join(
        emails.map((e) => sql`${e.toLowerCase()}`),
        sql`, `,
      )}) and not is_platform_admin`);
  }

  async deleteSessions(userId: string, kind?: string) {
    await this.db.execute(
      kind
        ? sql`delete from sessions where user_id = ${userId} and kind = ${kind}`
        : sql`delete from sessions where user_id = ${userId}`,
    );
  }

  /** Workspaces this user owns that someone else also belongs to: deleting the user would orphan them. */
  sharedOwned(userId: string) {
    return this.rows<{ id: string; name: string }>(sql`
      select w.id, w.name from workspaces w
      join workspace_members m on m.workspace_id = w.id and m.user_id = ${userId} and m.role = 'owner'
      where exists (select 1 from workspace_members o where o.workspace_id = w.id and o.user_id <> ${userId})
        and not exists (select 1 from workspace_members o2 where o2.workspace_id = w.id and o2.role = 'owner' and o2.user_id <> ${userId})`);
  }

  // ── workspaces ──

  workspaces(q: string, plan: string, status: string, p: Page) {
    const base = sql`
      select w.id, w.name, w.slug, w.plan, w.plan_cycle as "planCycle", w.plan_expires_at as "planExpiresAt",
        w.created_at as "createdAt", w.suspended_at as "suspendedAt",
        (select u.email from workspace_members m join users u on u.id = m.user_id
          where m.workspace_id = w.id and m.role = 'owner' order by m.joined_at limit 1) as "ownerEmail",
        (select count(*)::int from workspace_members m where m.workspace_id = w.id) as members,
        (select count(*)::int from projects p where p.workspace_id = w.id) as projects,
        (select count(*)::int from test_cases c join projects p on p.id = c.project_id
          where p.workspace_id = w.id and c.deleted_at is null) as "testCases",
        (select coalesce(sum(j.cost_usd), 0)::float from ai_jobs j
          where j.workspace_id = w.id and j.created_at > date_trunc('month', now())) as "aiCostMonthUsd"
      from workspaces w
      where (${q} = '' or w.name ilike ${like(q)} or w.slug ilike ${like(q)})
        and (${plan} = '' or w.plan::text = ${plan})
        and (${status} = '' or (${status} = 'suspended' and w.suspended_at is not null)
          or (${status} = 'active' and w.suspended_at is null))`;
    return this.page(base, sql`order by w.created_at desc`, p);
  }

  async workspace(id: string) {
    const [ws] = await this.rows(sql`
      select w.id, w.name, w.slug, w.plan, w.plan_cycle as "planCycle", w.plan_expires_at as "planExpiresAt",
        w.created_at as "createdAt", w.suspended_at as "suspendedAt", w.suspended_reason as "suspendedReason",
        w.sso_domain as "ssoDomain", w.ai_model as "aiModel", w.limit_overrides as "limitOverrides",
        (select count(*)::int from projects p where p.workspace_id = w.id and p.archived_at is null) as "activeProjects",
        (select count(*)::int from test_cases c join projects p on p.id = c.project_id where p.workspace_id = w.id and c.deleted_at is null) as "testCases",
        (select count(*)::int from workspace_members m where m.workspace_id = w.id and m.role <> 'viewer') as editors,
        (select count(*)::int from test_runs r join projects p on p.id = r.project_id where p.workspace_id = w.id) as runs,
        (select count(*)::int from bugs b join projects p on p.id = b.project_id where p.workspace_id = w.id) as bugs,
        (select count(*)::int from ai_jobs j where j.workspace_id = w.id and j.created_at > date_trunc('month', now())) as "aiJobsMonth",
        (select coalesce(sum(j.cost_usd), 0)::float from ai_jobs j where j.workspace_id = w.id and j.created_at > date_trunc('month', now())) as "aiCostMonthUsd"
      from workspaces w where w.id = ${id}`);
    if (!ws) return null;
    const [members, projects, orders] = await Promise.all([
      this.rows(sql`
        select u.id, u.email, u.name, m.role, m.joined_at as "joinedAt", u.locked_at as "lockedAt"
        from workspace_members m join users u on u.id = m.user_id
        where m.workspace_id = ${id}
        order by case m.role when 'owner' then 0 when 'admin' then 1 when 'member' then 2 else 3 end, m.joined_at`),
      this.projectRows(sql`p.workspace_id = ${id}`, 200, 0),
      this.rows(sql`
        select o.id, o.order_code as "orderCode", o.plan, o.cycle, o.amount_vnd as "amountVnd", o.status,
          o.paid_at as "paidAt", o.created_at as "createdAt"
        from billing_orders o where o.workspace_id = ${id} order by o.created_at desc limit 50`),
    ]);
    return { ...ws, members, projects, orders };
  }

  async setLimitOverrides(
    id: string,
    overrides: Record<string, number | null>,
  ) {
    await this.db.execute(
      sql`update workspaces set limit_overrides = ${JSON.stringify(overrides)}::jsonb where id = ${id}`,
    );
  }

  async workspaceBrief(id: string) {
    const [row] = await this.rows<{ id: string; name: string }>(
      sql`select id, name from workspaces where id = ${id}`,
    );
    return row;
  }

  async setPlan(
    id: string,
    plan: string,
    cycle: string | null,
    expiresAt: string | null,
  ) {
    await this.db.execute(sql`
      update workspaces set plan = ${plan}::workspace_plan, plan_cycle = ${cycle},
        plan_expires_at = ${expiresAt}::timestamptz, updated_at = now()
      where id = ${id}`);
  }

  async setSuspended(id: string, reason: string | null) {
    await this.db.execute(
      reason === null
        ? sql`update workspaces set suspended_at = null, suspended_reason = null where id = ${id}`
        : sql`update workspaces set suspended_at = now(), suspended_reason = ${reason} where id = ${id}`,
    );
  }

  // ── members of a workspace ──

  async member(workspaceId: string, userId: string) {
    const [row] = await this.rows<{ role: string; email: string }>(sql`
      select m.role::text as role, u.email from workspace_members m join users u on u.id = m.user_id
      where m.workspace_id = ${workspaceId} and m.user_id = ${userId}`);
    return row;
  }

  async owners(workspaceId: string) {
    const [row] = await this.rows<{ n: number }>(sql`
      select count(*)::int as n from workspace_members where workspace_id = ${workspaceId} and role = 'owner'`);
    return row?.n ?? 0;
  }

  async setMemberRole(workspaceId: string, userId: string, role: string) {
    await this.db.execute(sql`
      update workspace_members set role = ${role}::member_role
      where workspace_id = ${workspaceId} and user_id = ${userId}`);
  }

  /** Out of the workspace and of its projects. */
  async removeMember(workspaceId: string, userId: string) {
    await this.db.execute(sql`
      delete from project_members where user_id = ${userId}
        and project_id in (select id from projects where workspace_id = ${workspaceId})`);
    await this.db.execute(sql`
      delete from workspace_members where workspace_id = ${workspaceId} and user_id = ${userId}`);
  }

  // ── payment orders ──

  async order(id: string) {
    const [row] = await this.rows<{
      id: string;
      orderCode: number;
      status: string;
      plan: string;
      workspaceId: string;
      workspaceName: string | null;
    }>(sql`
      select o.id, o.order_code::int as "orderCode", o.status, o.plan, o.workspace_id as "workspaceId", w.name as "workspaceName"
      from billing_orders o left join workspaces w on w.id = o.workspace_id where o.id = ${id}`);
    return row;
  }

  async setOrderStatus(id: string, status: string, from: string[]) {
    const res = await this.db.execute(sql`
      update billing_orders set status = ${status}
      where id = ${id} and status = any(array[${sql.join(
        from.map((s) => sql`${s}`),
        sql`, `,
      )}]::text[])`);
    return (res.rowCount ?? 0) > 0;
  }

  // ── projects ──

  private projectRows(where: SQL, limit: number, skip: number) {
    return this.rows(sql`
      select p.id, p.key, p.name, p.workspace_id as "workspaceId", w.name as "workspaceName",
        p.archived_at as "archivedAt", p.created_at as "createdAt",
        (select count(*)::int from test_cases c where c.project_id = p.id and c.deleted_at is null) as "testCases",
        (select count(*)::int from test_runs r where r.project_id = p.id) as runs,
        (select count(*)::int from bugs b where b.project_id = p.id) as bugs,
        (select max(r.created_at) from test_runs r where r.project_id = p.id) as "lastRunAt"
      from projects p join workspaces w on w.id = p.workspace_id
      where ${where}
      order by p.created_at desc limit ${limit} offset ${skip}`);
  }

  async projects(q: string, p: Page) {
    const where = sql`(${q} = '' or p.name ilike ${like(q)} or p.key ilike ${like(q)} or w.name ilike ${like(q)})`;
    const [items, total] = await Promise.all([
      this.projectRows(where, p.pageSize, offset(p)),
      this.rows<{ n: number }>(
        sql`select count(*)::int as n from projects p join workspaces w on w.id = p.workspace_id where ${where}`,
      ),
    ]);
    return { items, total: total[0]?.n ?? 0 };
  }

  async projectBrief(id: string) {
    const [row] = await this.rows<{
      id: string;
      key: string;
      name: string;
      workspaceId: string;
    }>(
      sql`select id, key, name, workspace_id as "workspaceId" from projects where id = ${id}`,
    );
    return row;
  }

  // ── AI ──

  aiJobs(
    f: { status: string; kind: string; workspaceId: string; model: string },
    p: Page,
  ) {
    const base = sql`
      select j.id, j.kind, j.status, j.model, j.input_tokens as "inputTokens", j.output_tokens as "outputTokens",
        j.cost_usd::float as "costUsd", j.error, j.created_at as "createdAt", j.started_at as "startedAt",
        j.finished_at as "finishedAt",
        extract(epoch from (j.finished_at - j.started_at))::float as seconds,
        j.workspace_id as "workspaceId", w.name as "workspaceName", u.email as "requestedBy"
      from ai_jobs j
      left join workspaces w on w.id = j.workspace_id
      left join users u on u.id = j.requested_by
      where (${f.status} = '' or j.status::text = ${f.status})
        and (${f.kind} = '' or j.kind::text = ${f.kind})
        and (${f.workspaceId} = '' or j.workspace_id::text = ${f.workspaceId})
        and (${f.model} = '' or j.model = ${f.model})`;
    return this.page(base, sql`order by j.created_at desc`, p);
  }

  /** By model and by kind over the window: how many, how slow, how costly, how often failing. */
  async aiStats(days: number) {
    const since = sql`now() - (${days} || ' days')::interval`;
    const group = (col: SQL) =>
      this.rows(sql`
        select ${col} as key, count(*)::int as jobs,
          count(*) filter (where status = 'failed')::int as failed,
          coalesce(sum(cost_usd), 0)::float as "costUsd",
          coalesce(sum(input_tokens), 0)::bigint as "inputTokens",
          coalesce(sum(output_tokens), 0)::bigint as "outputTokens",
          avg(extract(epoch from (finished_at - started_at))) filter (where status = 'succeeded')::float as "avgSeconds",
          percentile_cont(0.95) within group (order by extract(epoch from (finished_at - started_at)))
            filter (where status = 'succeeded')::float as "p95Seconds"
        from ai_jobs where created_at > ${since}
        group by 1 order by jobs desc`);
    const [byModel, byKind, byWorkspace] = await Promise.all([
      group(sql`coalesce(model, '—')`),
      group(sql`kind::text`),
      this.rows(sql`
        select j.workspace_id as "workspaceId", coalesce(w.name, '—') as "workspaceName",
          count(*)::int as jobs, coalesce(sum(j.cost_usd), 0)::float as "costUsd"
        from ai_jobs j left join workspaces w on w.id = j.workspace_id
        where j.created_at > ${since}
        group by 1, 2 order by "costUsd" desc limit 20`),
    ]);
    return { byModel, byKind, byWorkspace };
  }

  // ── billing ──

  orders(status: string, p: Page) {
    const base = sql`
      select o.id, o.order_code as "orderCode", o.plan, o.cycle, o.amount_vnd as "amountVnd", o.status,
        o.provider, o.paid_at as "paidAt", o.created_at as "createdAt",
        o.workspace_id as "workspaceId", w.name as "workspaceName", u.email as "createdBy"
      from billing_orders o
      left join workspaces w on w.id = o.workspace_id
      left join users u on u.id = o.created_by
      where (${status} = '' or o.status::text = ${status})`;
    return this.page(base, sql`order by o.created_at desc`, p);
  }

  // ── activity ──

  /**
   * The activity log of every workspace. Filters: text (action, email, name of the thing, IP), workspace,
   * person, kinds of thing (entity types; "auth" = sign-ins), only failures, and how many days back.
   * Only the filters in use reach the query (so the indexes on time / person / action work), and the total is
   * counted up to ACTIVITY_COUNT_CAP: past that the page says "10,000+" instead of counting every line again
   * on each page.
   */
  async activity(
    f: {
      q: string;
      workspaceId: string;
      actorUserId: string;
      types: string[];
      failed: boolean;
      days: number;
    },
    p: Page,
  ) {
    const where: SQL[] = [];
    if (f.workspaceId) where.push(sql`a.workspace_id = ${f.workspaceId}::uuid`);
    if (f.actorUserId)
      where.push(sql`a.actor_user_id = ${f.actorUserId}::uuid`);
    if (f.days > 0)
      where.push(
        sql`a.created_at > now() - make_interval(days => ${f.days}::int)`,
      );
    if (f.failed) where.push(sql`a.action like '%.failed'`);
    if (f.types.length) {
      const list = sql`array[${sql.join(
        f.types.map((x) => sql`${x}`),
        sql`, `,
      )}]::text[]`;
      where.push(
        f.types.includes('auth')
          ? sql`(a.entity_type = any(${list}) or a.action like 'auth.%')`
          : sql`a.entity_type = any(${list})`,
      );
    }
    const q = f.q.trim();
    if (q) {
      const l = like(q);
      where.push(sql`(a.action ilike ${l} or a.entity_type ilike ${l}
          or coalesce(u.email, a.metadata->>'actorEmail') ilike ${l}
          or a.metadata->>'label' ilike ${l} or a.metadata->>'ip' ilike ${l})`);
    }
    const filter = where.length
      ? sql`where ${sql.join(where, sql` and `)}`
      : sql``;
    // the person is joined for the count only when the text search needs their email
    const countJoin = q
      ? sql`left join users u on u.id = a.actor_user_id`
      : sql``;

    const [items, counted] = await Promise.all([
      this.rows(sql`
        select a.id, a.action, a.entity_type as "entityType", a.entity_id as "entityId", a.actor_type as "actorType",
          a.metadata, a.created_at as "createdAt", a.workspace_id as "workspaceId",
          coalesce(w.name, a.metadata->>'workspaceName') as "workspaceName",
          a.actor_user_id as "actorUserId",
          coalesce(u.email, a.metadata->>'actorEmail') as "actorEmail",
          coalesce(u.name, a.metadata->>'actorName') as "actorName"
        from audit_log a
        left join workspaces w on w.id = a.workspace_id
        left join users u on u.id = a.actor_user_id
        ${filter}
        order by a.created_at desc, a.id desc
        limit ${p.pageSize} offset ${offset(p)}`),
      this.rows<{ n: number }>(sql`
        select count(*)::int as n from (
          select 1 from audit_log a ${countJoin} ${filter} limit ${ACTIVITY_COUNT_CAP + 1}
        ) as counted`),
    ]);
    const n = counted[0]?.n ?? 0;
    return {
      items,
      total: Math.min(n, ACTIVITY_COUNT_CAP),
      more: n > ACTIVITY_COUNT_CAP,
    };
  }

  adminActions(p: Page & { adminId?: string }) {
    const adminId = p.adminId ?? '';
    const base = sql`
      select x.id, x.action, x.target_type as "targetType", x.target_id as "targetId", x.target_label as "targetLabel",
        x.details, x.created_at as "createdAt", u.email as "adminEmail"
      from admin_actions x left join users u on u.id = x.admin_id
      where (${adminId} = '' or x.admin_id::text = ${adminId})`;
    return this.page(base, sql`order by x.created_at desc`, p);
  }

  async logAction(a: {
    adminId: string;
    action: string;
    targetType: string;
    targetId: string | null;
    targetLabel: string | null;
    details?: Record<string, unknown>;
  }) {
    await this.db.execute(sql`
      insert into admin_actions (admin_id, action, target_type, target_id, target_label, details)
      values (${a.adminId}, ${a.action}, ${a.targetType}, ${a.targetId}, ${a.targetLabel},
        ${JSON.stringify(a.details ?? {})}::jsonb)`);
  }
}
