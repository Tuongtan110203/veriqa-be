import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  projects,
  testReports,
  users,
  workspaceMembers,
  workspaces,
} from '../../../db/schema';
import { effectiveRole } from '../../projects/effective-role';

const t = testReports;
export type ReportRow = typeof t.$inferSelect;

/** How far back "it already failed before" looks. */
const LOOK_BACK_DAYS = 14;

export type Window = { from: string; to: string; branch: string | null };

export type TestChange = {
  title: string;
  suiteName: string | null;
  filePath: string | null;
  code: string | null;
  browsers: string[];
  error: string | null;
  runId: string;
  failsNow: boolean;
  failedBefore: boolean;
};

@Injectable()
export class TestReportRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  // ── settings ──
  async find(projectId: string, db: Executor = this.db) {
    const [row] = await db.select().from(t).where(eq(t.projectId, projectId));
    return row;
  }

  async save(values: typeof t.$inferInsert, db: Executor = this.db) {
    const { projectId, ...set } = values;
    await db
      .insert(t)
      .values(values)
      .onConflictDoUpdate({
        target: t.projectId,
        set: { ...set, updatedAt: sql`now()` },
      });
    return await this.find(projectId, db);
  }

  async markSent(projectId: string, at: string, db: Executor = this.db) {
    await db
      .update(t)
      .set({ lastSentAt: at })
      .where(eq(t.projectId, projectId));
  }

  async markSkipped(projectId: string, at: string, db: Executor = this.db) {
    await db.update(t).set({ skippedAt: at }).where(eq(t.projectId, projectId));
  }

  /** As the schedules: each due report is taken once and moved to its next time. */
  async claimDue(next: (row: ReportRow) => Date) {
    return this.db.transaction(async (tx) => {
      const due = await tx
        .select({
          row: t,
          active: sql<boolean>`(${projects.archivedAt} is null and ${workspaces.suspendedAt} is null)`,
        })
        .from(t)
        .innerJoin(projects, eq(projects.id, t.projectId))
        .innerJoin(workspaces, eq(workspaces.id, projects.workspaceId))
        .where(and(eq(t.enabled, true), lte(t.nextSendAt, sql`now()`)))
        .orderBy(asc(t.nextSendAt))
        .limit(50)
        .for('update', { of: t, skipLocked: true });
      for (const { row } of due)
        await tx
          .update(t)
          .set({ nextSendAt: next(row).toISOString() })
          .where(eq(t.projectId, row.projectId));
      return due;
    });
  }

  /** Of these people, the ones who can open the project now. */
  async people(projectId: string, userIds: string[], db: Executor = this.db) {
    if (!userIds.length) return [];
    const rows = await db
      .select({
        userId: users.id,
        email: users.email,
        locale: users.locale,
        role: effectiveRole,
      })
      .from(projects)
      .innerJoin(
        workspaceMembers,
        eq(workspaceMembers.workspaceId, projects.workspaceId),
      )
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(and(eq(projects.id, projectId), inArray(users.id, userIds)));
    return rows.filter((r) => r.role !== 'none');
  }

  // ── what the report says ──
  /** Finished automated runs of the period, newest first. */
  async runs(projectId: string, w: Window, db: Executor = this.db) {
    const res = await db.execute<{
      id: string;
      number: number;
      name: string;
      status: string;
      trigger: string;
      branch: string | null;
      total: number;
      passed: number;
      failed: number;
      flaky: number;
      skipped: number;
      durationMs: number | null;
      finishedAt: string;
    }>(sql`
      select id, number, name, status, trigger, branch, total, passed, failed, flaky, skipped,
        duration_ms as "durationMs", finished_at as "finishedAt"
      from test_runs
      where ${this.finished(projectId, w.from, w.to, w.branch)}
      order by finished_at desc`);
    return res.rows;
  }

  /** Every test of the period once, by its newest result; it counts as failed when it fails in any browser. */
  async totals(projectId: string, w: Window, db: Executor = this.db) {
    const res = await db.execute<{
      tests: number;
      passed: number;
      failed: number;
      flaky: number;
    }>(sql`
      with ${this.newest('now_results', projectId, w.from, w.to, w.branch)}, tests as (
        select bool_or(status in ('failed', 'blocked')) as failed, bool_or(status = 'flaky') as flaky
        from now_results where not quarantined
        group by file_path, suite_name, title
      )
      select count(*)::int as tests, count(*) filter (where failed)::int as failed,
        count(*) filter (where flaky and not failed)::int as flaky,
        count(*) filter (where not flaky and not failed)::int as passed
      from tests`);
    return res.rows[0];
  }

  /** Tests that fail now or failed the time before the period (new, still failing and fixed ones). */
  async changes(
    projectId: string,
    w: Window,
    db: Executor = this.db,
  ): Promise<TestChange[]> {
    const before = new Date(
      Date.parse(w.from) - LOOK_BACK_DAYS * 86_400_000,
    ).toISOString();
    const res = await db.execute<TestChange>(sql`
      with ${this.newest('now_results', projectId, w.from, w.to, w.branch)},
      -- only tests that failed at all in the time before are worth sorting out
      suspects as (
        select distinct r.title from test_results r join test_runs run on run.id = r.run_id
        where ${this.finished(projectId, before, w.from, w.branch, 'run')} and r.status = 'failed'
      ),
      ${this.newest('was_results', projectId, before, w.from, w.branch, sql`and r.title in (select title from suspects)`)},
      was as (
        select file_path, suite_name, title, bool_or(status = 'failed') as failed
        from was_results group by file_path, suite_name, title
      ),
      tests as (
        select file_path, suite_name, title, bool_or(status in ('failed', 'blocked')) as failed,
          max(case_code) as case_code,
          array_remove(array_agg(distinct browser) filter (where status in ('failed', 'blocked')), null) as browsers,
          (array_agg(left(error_message, 400) order by finished_at desc)
            filter (where status in ('failed', 'blocked')))[1] as error,
          (array_agg(run_id order by (status in ('failed', 'blocked')) desc, finished_at desc))[1] as run_id
        from now_results where not quarantined
        group by file_path, suite_name, title
      )
      select t.title, t.suite_name as "suiteName", t.file_path as "filePath", t.case_code as code,
        coalesce(t.browsers, '{}') as browsers, t.error, t.run_id as "runId", t.failed as "failsNow",
        coalesce(was.failed, false) as "failedBefore"
      from tests t
      left join was on was.title = t.title and was.file_path is not distinct from t.file_path
        and was.suite_name is not distinct from t.suite_name
      where t.failed or was.failed
      order by t.file_path nulls last, t.suite_name nulls last, t.title`);
    return res.rows;
  }

  /** Runs a schedule asked CI for that brought no results (yet), or were given up in the period. */
  async unanswered(projectId: string, w: Window, db: Executor = this.db) {
    const res = await db.execute<{
      name: string;
      status: string;
      startedAt: string;
    }>(sql`
      select name, status, created_at as "startedAt" from test_runs
      where project_id = ${projectId} and kind = 'automated' and trigger = 'schedule'
        and (created_at > ${w.from} or (status = 'cancelled' and finished_at > ${w.from}))
        and created_at <= ${w.to} and status in ('queued', 'running', 'cancelled')
      order by created_at desc limit 10`);
    return res.rows;
  }

  private finished(
    projectId: string,
    from: string,
    to: string,
    branch: string | null,
    alias = 'test_runs',
  ) {
    const run = sql.raw(alias);
    return sql`${run}.project_id = ${projectId} and ${run}.kind = 'automated' and ${run}.status in ('passed', 'failed')
      and ${run}.finished_at > ${from} and ${run}.finished_at <= ${to}
      ${branch ? sql`and ${run}.branch = ${branch}` : sql``}`;
  }

  /** A CTE with the newest result per test and browser of the runs finished in the period. */
  private newest(
    name: string,
    projectId: string,
    from: string,
    to: string,
    branch: string | null,
    extra = sql``,
  ) {
    return sql`${sql.raw(name)} as (
        select distinct on (r.file_path, r.suite_name, r.title, r.browser)
          r.file_path, r.suite_name, r.title, r.browser, r.status, r.quarantined, r.case_code, r.error_message,
          r.run_id, run.finished_at
        from test_results r join test_runs run on run.id = r.run_id
        where ${this.finished(projectId, from, to, branch, 'run')}
          and r.status in ('passed', 'failed', 'flaky', 'blocked') ${extra}
        order by r.file_path, r.suite_name, r.title, r.browser, run.finished_at desc, r.retries desc
      )`;
  }
}
