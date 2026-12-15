import { sql } from 'drizzle-orm';
import { createTestApp } from './test-app';

describe('Billing usage, project health stats, and case links (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await ctx.reset();
  });

  it('returns workspace billing catalog & live usage', async () => {
    const owner = await ctx.signUp('Owner', 'owner@veriqa.test');
    const p = (
      await ctx
        .http()
        .post(`/workspaces/${owner.workspaceId}/projects`)
        .set('Cookie', owner.cookie)
        .send({ key: 'BILL', name: 'Billing Demo' })
        .expect(201)
    ).body.data as { id: string };

    await ctx
      .http()
      .post(`/projects/${p.id}/test-cases`)
      .set('Cookie', owner.cookie)
      .send({ title: 'Checkout happy path' })
      .expect(201);

    const res = await ctx
      .http()
      .get(`/workspaces/${owner.workspaceId}/billing`)
      .set('Cookie', owner.cookie)
      .expect(200);

    const body = res.body as {
      data: { plans: { id: string }[]; usage: unknown };
    };
    expect(body.data).toMatchObject({
      plan: 'free',
      billingAvailable: expect.any(Boolean),
      usage: {
        editors: 1,
        viewers: 0,
        projects: 1,
        archivedProjects: 0,
        testCases: 1,
        ai: { jobsThisMonth: 0, turnsUsed: 0, turnsLimit: 10 },
        storage: { usedBytes: 0, fileCount: 0 },
      },
    });
    expect(body.data.plans.map((x) => x.id)).toEqual([
      'free',
      'team',
      'business',
      'enterprise',
    ]);
  });

  it('computes real passRate, passTrend, and lastRun on projects', async () => {
    const owner = await ctx.signUp('Owner', 'owner@veriqa.test');
    const p = (
      await ctx
        .http()
        .post(`/workspaces/${owner.workspaceId}/projects`)
        .set('Cookie', owner.cookie)
        .send({ key: 'HLTH', name: 'Health Project' })
        .expect(201)
    ).body.data as { id: string; passRate: number | null; lastRun: unknown };

    expect(p.passRate).toBeNull();
    expect(p.lastRun).toBeNull();

    const c1 = (
      await ctx
        .http()
        .post(`/projects/${p.id}/test-cases`)
        .set('Cookie', owner.cookie)
        .send({ title: 'Case 1' })
        .expect(201)
    ).body.data as { id: string };

    const run = (
      await ctx
        .http()
        .post(`/projects/${p.id}/runs`)
        .set('Cookie', owner.cookie)
        .send({ name: 'Smoke', environment: 'staging', caseIds: [c1.id] })
        .expect(201)
    ).body.data as { id: string };

    const results = (
      await ctx
        .http()
        .get(`/projects/${p.id}/runs/${run.id}/results`)
        .set('Cookie', owner.cookie)
        .expect(200)
    ).body.data as { id: string }[];

    await ctx
      .http()
      .patch(`/projects/${p.id}/runs/${run.id}/results/${results[0].id}`)
      .set('Cookie', owner.cookie)
      .send({ status: 'passed' })
      .expect(200);

    await ctx
      .http()
      .post(`/projects/${p.id}/runs/${run.id}/complete`)
      .set('Cookie', owner.cookie)
      .expect(200);

    const list = await ctx
      .http()
      .get(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(list.body.data[0]).toMatchObject({
      id: p.id,
      passRate: 100,
      passTrend: [100],
      lastRun: {
        id: run.id,
        status: 'passed',
        environment: 'staging',
      },
    });
  });

  it('returns linkedRequirements and linkedScripts on test case detail', async () => {
    const owner = await ctx.signUp('Owner', 'owner@veriqa.test');
    const p = (
      await ctx
        .http()
        .post(`/workspaces/${owner.workspaceId}/projects`)
        .set('Cookie', owner.cookie)
        .send({ key: 'LNK', name: 'Links Project' })
        .expect(201)
    ).body.data as { id: string };

    const tc = (
      await ctx
        .http()
        .post(`/projects/${p.id}/test-cases`)
        .set('Cookie', owner.cookie)
        .send({ title: 'Login succeeds', automated: true })
        .expect(201)
    ).body.data as { id: string };

    const req = (
      await ctx
        .http()
        .post(`/projects/${p.id}/requirements`)
        .set('Cookie', owner.cookie)
        .attach('file', Buffer.from('User must log in with email'), {
          filename: 'auth.txt',
          contentType: 'text/plain',
        })
        .expect(201)
    ).body.data as { id: string; code: string };

    await ctx.db.execute(
      sql`insert into acceptance_criteria (id, requirement_id, code, position, text)
          values ('019b0000-0000-7000-8000-000000000001', ${req.id}, 'AC1', 1, 'Valid credentials sign in')`,
    );
    await ctx.db.execute(
      sql`insert into criterion_test_cases (criterion_id, test_case_id)
          values ('019b0000-0000-7000-8000-000000000001', ${tc.id})`,
    );
    await ctx.db.execute(
      sql`insert into scripts (id, project_id, path, status, content, author_id)
          values ('019b0000-0000-7000-8000-000000000002', ${p.id}, 'tests/login.spec.ts', 'approved', 'test("login", async () => {});', ${owner.userId})`,
    );
    await ctx.db.execute(
      sql`insert into script_test_cases (script_id, test_case_id)
          values ('019b0000-0000-7000-8000-000000000002', ${tc.id})`,
    );

    const detail = await ctx
      .http()
      .get(`/projects/${p.id}/test-cases/${tc.id}`)
      .set('Cookie', owner.cookie)
      .expect(200);

    expect(detail.body.data.linkedRequirements).toEqual([
      {
        id: req.id,
        code: req.code,
        title: 'auth',
        status: expect.any(String),
        criteria: [
          {
            id: '019b0000-0000-7000-8000-000000000001',
            code: 'AC1',
            text: 'Valid credentials sign in',
          },
        ],
      },
    ]);
    expect(detail.body.data.linkedScripts).toMatchObject([
      {
        id: '019b0000-0000-7000-8000-000000000002',
        path: 'tests/login.spec.ts',
        status: 'approved',
        content: 'test("login", async () => {});',
        pullRequest: null,
      },
    ]);
  });
});
