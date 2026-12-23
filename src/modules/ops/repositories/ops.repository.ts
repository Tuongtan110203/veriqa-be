import { Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import type { SystemEventKind } from '../../../common/system-events';
import { type Database, InjectDb } from '../../../db/database.module';

type Row = Record<string, unknown>;
const like = (q: string) => `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
/** Lists count their lines up to this many (then "10,000+"). */
const COUNT_CAP = 10_000;

type DigestCounts = Record<
  | 'newUsers'
  | 'users'
  | 'activeUsers'
  | 'newWorkspaces'
  | 'workspaces'
  | 'paidOrders'
  | 'revenueVnd'
  | 'pendingOrders'
  | 'aiJobs'
  | 'aiFailed'
  | 'aiCostUsd'
  | 'supportWaiting'
  | 'failedSignIns'
  | 'serverErrors'
  | 'mailErrors'
  | 'webhookErrors'
  | 'jobErrors',
  number
>;

/** What the admin site keeps about running Veriqa: system events, its own settings, alerts sent, digest numbers. */
@Injectable()
export class OpsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  private async rows<T = Row>(q: SQL) {
    return (await this.db.execute(q)).rows as T[];
  }

  // ── system events ──

  async insertEvent(e: {
    kind: SystemEventKind;
    message: string;
    details: Record<string, unknown>;
  }) {
    await this.db.execute(sql`
      insert into system_events (kind, message, details)
      values (${e.kind}, ${e.message}, ${JSON.stringify(e.details)}::jsonb)`);
  }

  async events(
    f: { kind: string; q: string; days: number },
    p: { page: number; pageSize: number },
  ) {
    const where: SQL[] = [];
    if (f.kind) where.push(sql`kind = ${f.kind}`);
    if (f.days > 0)
      where.push(
        sql`created_at > now() - make_interval(days => ${f.days}::int)`,
      );
    if (f.q.trim()) {
      const l = like(f.q.trim());
      where.push(
        sql`(message ilike ${l} or details->>'path' ilike ${l} or details->>'to' ilike ${l})`,
      );
    }
    const filter = where.length
      ? sql`where ${sql.join(where, sql` and `)}`
      : sql``;
    const [items, counted] = await Promise.all([
      this.rows(sql`
        select id::text, kind, message, details, created_at as "createdAt"
        from system_events ${filter}
        order by created_at desc, id desc
        limit ${p.pageSize} offset ${(p.page - 1) * p.pageSize}`),
      this.rows<{ n: number }>(sql`
        select count(*)::int as n from (select 1 from system_events ${filter} limit ${COUNT_CAP + 1}) x`),
    ]);
    const n = counted[0]?.n ?? 0;
    return { items, total: Math.min(n, COUNT_CAP), more: n > COUNT_CAP };
  }

  /** Counts per kind for the last 24 hours and 7 days, and one row per day and kind for the last 14 days. */
  async eventSummary() {
    const [totals, daily, top] = await Promise.all([
      this.rows<{ kind: string; day: number; week: number }>(sql`
        select kind,
          count(*) filter (where created_at > now() - interval '1 day')::int as day,
          count(*)::int as week
        from system_events where created_at > now() - interval '7 days' group by kind`),
      this.rows<{ date: string; kind: string; n: number }>(sql`
        select to_char(date_trunc('day', created_at), 'YYYY-MM-DD') as date, kind, count(*)::int as n
        from system_events where created_at > now() - interval '14 days'
        group by 1, 2 order by 1`),
      // the same failure many times: what to fix first
      this.rows<{ kind: string; message: string; n: number; last: string }>(sql`
        select kind, left(message, 200) as message, count(*)::int as n, max(created_at) as last
        from system_events where created_at > now() - interval '7 days'
        group by 1, 2 order by n desc, last desc limit 6`),
    ]);
    return { totals, daily, top };
  }

  async pruneEvents(days: number) {
    const res = await this.db.execute(
      sql`delete from system_events where created_at < now() - make_interval(days => ${days}::int)`,
    );
    return res.rowCount ?? 0;
  }

  // ── settings ──

  async setting<T>(key: string): Promise<T | null> {
    const [row] = await this.rows<{ value: T }>(
      sql`select value from platform_settings where key = ${key}`,
    );
    return row?.value ?? null;
  }

  async saveSetting(key: string, value: unknown, by: string | null) {
    await this.db.execute(sql`
      insert into platform_settings (key, value, updated_by) values (${key}, ${JSON.stringify(value)}::jsonb, ${by})
      on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by`);
  }

  // ── alerts ──

  async alertedWithin(kind: string, key: string, hours: number) {
    const [row] = await this.rows<{ n: number }>(sql`
      select count(*)::int as n from admin_alerts
      where kind = ${kind} and key = ${key} and created_at > now() - make_interval(hours => ${hours}::int)`);
    return (row?.n ?? 0) > 0;
  }

  async insertAlert(a: {
    kind: string;
    key: string;
    title: string;
    body: string;
    details?: Record<string, unknown>;
  }) {
    await this.db.execute(sql`
      insert into admin_alerts (kind, key, title, body, details)
      values (${a.kind}, ${a.key}, ${a.title}, ${a.body}, ${JSON.stringify(a.details ?? {})}::jsonb)`);
  }

  recentAlerts(limit: number) {
    return this.rows(sql`
      select id::text, kind, title, body, details, created_at as "createdAt"
      from admin_alerts order by created_at desc limit ${limit}`);
  }

  platformAdmins() {
    return this.rows<{ id: string; email: string; name: string }>(sql`
      select id, email, name from users where is_platform_admin and locked_at is null and email_verified_at is not null`);
  }

  // ── what the checks look at ──

  async serverErrorsSince(minutes: number) {
    const [row] = await this.rows<{ n: number; last: string | null }>(sql`
      select count(*)::int as n, max(message) as last from system_events
      where kind = 'http' and created_at > now() - make_interval(mins => ${minutes}::int)`);
    return row ?? { n: 0, last: null };
  }

  failedSignInsByIp(minutes: number, atLeast: number) {
    return this.rows<{ ip: string; n: number; emails: string[] }>(sql`
      select metadata->>'ip' as ip, count(*)::int as n,
        (array_agg(distinct coalesce(metadata->>'actorEmail', metadata->'body'->>'email')))[1:5] as emails
      from audit_log
      where action = 'auth.login.failed' and created_at > now() - make_interval(mins => ${minutes}::int)
        and metadata->>'ip' is not null
      group by 1 having count(*) >= ${atLeast} order by n desc limit 5`);
  }

  /** AI money spent since the start of today in the given time zone. */
  async aiCostToday(timeZone: string) {
    const [row] = await this.rows<{ usd: number; jobs: number }>(sql`
      select coalesce(sum(cost_usd), 0)::float as usd, count(*)::int as jobs from ai_jobs
      where created_at >= (date_trunc('day', now() at time zone ${timeZone}) at time zone ${timeZone})`);
    return row ?? { usd: 0, jobs: 0 };
  }

  /** Everything the daily digest tells, over the last 24 hours. */
  async digest() {
    const [n] = await this.rows<DigestCounts>(sql`
      select
        (select count(*) from users where created_at > now() - interval '1 day')::int as "newUsers",
        (select count(*) from users)::int as "users",
        (select count(*) from users where last_seen_at > now() - interval '1 day')::int as "activeUsers",
        (select count(*) from workspaces where created_at > now() - interval '1 day')::int as "newWorkspaces",
        (select count(*) from workspaces)::int as "workspaces",
        (select count(*) from billing_orders where status = 'paid' and paid_at > now() - interval '1 day')::int as "paidOrders",
        (select coalesce(sum(amount_vnd), 0) from billing_orders where status = 'paid' and paid_at > now() - interval '1 day')::bigint::float as "revenueVnd",
        (select count(*) from billing_orders where status = 'pending')::int as "pendingOrders",
        (select count(*) from ai_jobs where created_at > now() - interval '1 day')::int as "aiJobs",
        (select count(*) from ai_jobs where status = 'failed' and created_at > now() - interval '1 day')::int as "aiFailed",
        (select coalesce(sum(cost_usd), 0) from ai_jobs where created_at > now() - interval '1 day')::float as "aiCostUsd",
        (select count(*) from assistant_conversations where support_status = 'waiting')::int as "supportWaiting",
        (select count(*) from audit_log where action = 'auth.login.failed' and created_at > now() - interval '1 day')::int as "failedSignIns",
        (select count(*) from system_events where kind = 'http' and created_at > now() - interval '1 day')::int as "serverErrors",
        (select count(*) from system_events where kind = 'mail' and created_at > now() - interval '1 day')::int as "mailErrors",
        (select count(*) from system_events where kind = 'webhook' and created_at > now() - interval '1 day')::int as "webhookErrors",
        (select count(*) from system_events where kind = 'job' and created_at > now() - interval '1 day')::int as "jobErrors"`);
    const expiring = await this.rows<{
      id: string;
      name: string;
      plan: string;
      expiresAt: string;
    }>(sql`
      select id, name, plan, plan_expires_at as "expiresAt" from workspaces
      where plan <> 'free' and plan_expires_at between now() and now() + interval '7 days'
      order by plan_expires_at limit 10`);
    return { ...n, expiring };
  }
}
