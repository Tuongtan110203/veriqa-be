import { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Database } from '../src/db/database.module';
import { App } from 'supertest/types';
import { createTestApp, ErrorBody } from './test-app';

describe('Analytics Overview (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<Awaited<ReturnType<typeof createTestApp>>['http']>;
  let reset: () => Promise<void>;
  let signUp: Awaited<ReturnType<typeof createTestApp>>['signUp'];
  let db: Database;

  beforeAll(async () => {
    const ctx = await createTestApp();
    app = ctx.app;
    http = ctx.http();
    reset = ctx.reset;
    signUp = ctx.signUp;
    db = ctx.db;
  });

  beforeEach(async () => {
    await reset();
  });

  afterAll(async () => {
    await app.close();
  });

  it('computes real workspace overview metrics, live runs, and project breakdown', async () => {
    const owner = await signUp('Owner', 'owner@veriqa.test', 'Acme');
    const projRes = await http
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'PAY', name: 'Payments', defaultEnvironment: 'staging' })
      .expect(201);
    const projectId = projRes.body.data.id as string;

    await http
      .post(`/projects/${projectId}/test-cases`)
      .set('Cookie', owner.cookie)
      .send({ title: 'Case 1', automated: true })
      .expect(201);
    await http
      .post(`/projects/${projectId}/test-cases`)
      .set('Cookie', owner.cookie)
      .send({ title: 'Case 2', automated: false })
      .expect(201);

    const tokRes = await http
      .post(`/workspaces/${owner.workspaceId}/api-tokens`)
      .set('Cookie', owner.cookie)
      .send({ name: 'CI' })
      .expect(201);
    const bearer = `Bearer ${tokRes.body.data.token as string}`;

    const runRes = await http
      .post(`/ingest/projects/${projectId}/runs`)
      .set('Authorization', bearer)
      .send({ name: 'Nightly', build: '#86' })
      .expect(201);
    const runId = runRes.body.data.id as string;

    await http
      .post(`/ingest/projects/${projectId}/runs/${runId}/results`)
      .set('Authorization', bearer)
      .send({
        results: [
          { title: 'A', status: 'passed', durationMs: 100 },
          { title: 'B', status: 'passed', durationMs: 200 },
          { title: 'C', status: 'failed', durationMs: 300 },
        ],
      })
      .expect(201);

    // While running, liveRuns should include it
    const liveOverview = await http
      .get(`/workspaces/${owner.workspaceId}/analytics/overview?days=7`)
      .set('Cookie', owner.cookie)
      .expect(200);

    expect(liveOverview.body.data.summary.totalCases).toBe(2);
    expect(liveOverview.body.data.summary.automatedCases).toBe(1);
    expect(liveOverview.body.data.summary.automationRate).toBe(50);
    expect(liveOverview.body.data.summary.activeRuns).toBe(1);
    expect(liveOverview.body.data.liveRuns).toHaveLength(1);
    // the number of the CI run is part of the run's title
    expect(liveOverview.body.data.liveRuns[0].build).toBe('#86');
    expect(liveOverview.body.data.projects).toHaveLength(1);
    expect(liveOverview.body.data.trends.length).toBeGreaterThanOrEqual(1);

    // Finish run -> liveRuns becomes empty
    await http
      .patch(`/ingest/projects/${projectId}/runs/${runId}/finish`)
      .set('Authorization', bearer)
      .send({ durationMs: 600 })
      .expect(200);

    const afterOverview = await http
      .get(
        `/workspaces/${owner.workspaceId}/analytics/overview?projectId=${projectId}&days=30`,
      )
      .set('Cookie', owner.cookie)
      .expect(200);

    expect(afterOverview.body.data.liveRuns).toHaveLength(0);
    expect(afterOverview.body.data.recentRuns[0].build).toBe('#86');
    expect(afterOverview.body.data.summary.failedRuns).toBe(1);
    expect(afterOverview.body.data.summary.passRate).toBe(66.7);
    expect(afterOverview.body.data.distribution.passed).toBe(2);
    expect(afterOverview.body.data.distribution.failed).toBe(1);

    // The CI run is an automated run; manual runs are reported apart and stay empty here
    const byKind = afterOverview.body.data.byKind;
    expect(byKind.automated.totalRuns).toBe(1);
    expect(byKind.automated.passed).toBe(2);
    expect(byKind.automated.failed).toBe(1);
    expect(byKind.automated.passRate).toBe(66.7);
    expect(byKind.automated.flakyRate).toBe(0);
    expect(byKind.manual.totalRuns).toBe(0);
    expect(byKind.manual.executed).toBe(0);
    expect(byKind.manual.passRate).toBeNull();

    // Per-day split and flaky ranking
    const days = afterOverview.body.data.dailyByKind as Array<{
      manual: { runs: number };
      automated: { runs: number; passed: number };
    }>;
    expect(days.reduce((n, d) => n + d.automated.runs, 0)).toBe(1);
    expect(days.reduce((n, d) => n + d.automated.passed, 0)).toBe(2);
    expect(days.reduce((n, d) => n + d.manual.runs, 0)).toBe(0);
    // every day of the 30-day window is listed (31 calendar dates at most), days without runs included
    expect(days.length).toBeGreaterThanOrEqual(30);
    expect(days.length).toBeLessThanOrEqual(31);
    expect(afterOverview.body.data.trends).toHaveLength(days.length);
    const dates = (
      afterOverview.body.data.trends as Array<{ date: string }>
    ).map((d) => d.date);
    expect([...dates].sort()).toEqual(dates);
    expect(afterOverview.body.data.topFlaky).toEqual([]);
    expect(afterOverview.body.data).not.toHaveProperty('caseStatus');

    // Cross-workspace projectId -> 404
    const outsider = await signUp('Outsider', 'outsider@veriqa.test', 'Other');
    const otherProj = await http
      .post(`/workspaces/${outsider.workspaceId}/projects`)
      .set('Cookie', outsider.cookie)
      .send({ key: 'OTH', name: 'Other', defaultEnvironment: 'development' })
      .expect(201);
    const bad = await http
      .get(
        `/workspaces/${owner.workspaceId}/analytics/overview?projectId=${otherProj.body.data.id}`,
      )
      .set('Cookie', owner.cookie)
      .expect(404);
    expect((bad.body as ErrorBody).error.code).toBe('PROJECT_NOT_FOUND');
  });
  it('gives one pass rate everywhere: passed over executed (passed, failed, flaky, blocked), skipped left out', async () => {
    const owner = await signUp('Owner', 'owner@veriqa.test', 'Acme');
    const projectId = (
      await http
        .post(`/workspaces/${owner.workspaceId}/projects`)
        .set('Cookie', owner.cookie)
        .send({ key: 'PAY', name: 'Payments' })
        .expect(201)
    ).body.data.id as string;
    // 95 passed, 6 failed, 4 flaky, 1 blocked, 4 skipped → 95 / 106 = 89.6 %
    await db.execute(sql`
      insert into test_runs (project_id, number, name, kind, status, trigger, environment, passed, failed, flaky, blocked, skipped, total)
      values (${projectId}, 1, 'Release', 'manual', 'passed', 'manual', 'staging', 95, 6, 4, 1, 4, 110)`);
    const res = await http
      .get(`/workspaces/${owner.workspaceId}/analytics/overview?days=7`)
      .set('Cookie', owner.cookie)
      .expect(200);
    const d = res.body.data as {
      summary: { passRate: number };
      projects: { passRate: number }[];
      trends: { runs: number; passRate: number | null }[];
      byKind: { manual: { passRate: number } };
    };
    expect(d.summary.passRate).toBe(89.6);
    expect(d.projects[0].passRate).toBe(89.6);
    expect(d.trends.find((x) => x.runs > 0)?.passRate).toBe(89.6);
    expect(d.byKind.manual.passRate).toBe(89.6);
  });
});
