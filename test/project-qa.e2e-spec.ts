import { createTestApp } from './test-app';

describe('Enterprise QA features: Test Plans, Shared Steps, Environments, Issue Integrations, Revision Restore (e2e)', () => {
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

  it('manages test plans, shared steps, environments, issue integrations, and revision restore', async () => {
    const owner = await ctx.signUp('Owner', 'qa-owner@veriqa.test');
    const p = (
      await ctx
        .http()
        .post(`/workspaces/${owner.workspaceId}/projects`)
        .set('Cookie', owner.cookie)
        .send({ key: 'QAF', name: 'QA Features Project' })
        .expect(201)
    ).body.data as { id: string };

    // 1. Test Plans
    const plan = (
      await ctx
        .http()
        .post(`/projects/${p.id}/test-plans`)
        .set('Cookie', owner.cookie)
        .send({ name: 'Release v2.0', targetVersion: 'v2.0.0' })
        .expect(201)
    ).body.data as { id: string; name: string };
    expect(plan.name).toBe('Release v2.0');

    const plans = (
      await ctx
        .http()
        .get(`/projects/${p.id}/test-plans?q=Release&page=1&pageSize=10`)
        .set('Cookie', owner.cookie)
        .expect(200)
    ).body.data as {
      items: Array<{ id: string; stats: { readiness: string } }>;
      total: number;
    };
    expect(plans.total).toBe(1);
    expect(plans.items).toHaveLength(1);

    // 2. Shared Steps
    const shared = (
      await ctx
        .http()
        .post(`/projects/${p.id}/shared-steps`)
        .set('Cookie', owner.cookie)
        .send({
          title: 'Login as Admin',
          steps: [{ action: 'Enter admin creds', expected: 'Signed in' }],
        })
        .expect(201)
    ).body.data as { id: string; title: string };
    expect(shared.title).toBe('Login as Admin');

    await ctx
      .http()
      .patch(`/projects/${p.id}/shared-steps/${shared.id}`)
      .set('Cookie', owner.cookie)
      .send({ title: 'Login as Super Admin' })
      .expect(200);

    const sharedList = (
      await ctx
        .http()
        .get(`/projects/${p.id}/shared-steps?q=Super&page=1&pageSize=10`)
        .set('Cookie', owner.cookie)
        .expect(200)
    ).body.data as {
      items: Array<{ id: string; title: string }>;
      total: number;
    };
    expect(sharedList.total).toBe(1);
    expect(sharedList.items[0]?.title).toBe('Login as Super Admin');

    // 3. Environments
    const env = (
      await ctx
        .http()
        .post(`/projects/${p.id}/environments`)
        .set('Cookie', owner.cookie)
        .send({
          name: 'Chrome Staging',
          environment: 'staging',
          browser: 'chromium',
          os: 'linux',
        })
        .expect(201)
    ).body.data as { id: string; name: string };
    expect(env.name).toBe('Chrome Staging');

    // 4. Issue Integrations (Jira)
    const jira = (
      await ctx
        .http()
        .put(`/projects/${p.id}/issue-integrations`)
        .set('Cookie', owner.cookie)
        .send({
          provider: 'jira',
          baseUrl: 'https://veriqa.atlassian.net',
          projectKey: 'VER',
          email: 'qa@veriqa.test',
          apiToken: 'secret-token',
        })
        .expect(200)
    ).body.data as { provider: string; hasToken: boolean };
    expect(jira.provider).toBe('jira');
    expect(jira.hasToken).toBe(true);

    // 5. Test Case Revision Restore
    const tc = (
      await ctx
        .http()
        .post(`/projects/${p.id}/test-cases`)
        .set('Cookie', owner.cookie)
        .send({ title: 'Original Case Title' })
        .expect(201)
    ).body.data as { id: string };

    await ctx
      .http()
      .patch(`/projects/${p.id}/test-cases/${tc.id}`)
      .set('Cookie', owner.cookie)
      .send({ title: 'Edited Case Title' })
      .expect(200);

    const restored = (
      await ctx
        .http()
        .post(`/projects/${p.id}/test-cases/${tc.id}/revisions/1/restore`)
        .set('Cookie', owner.cookie)
        .expect(201)
    ).body.data as { title: string };
    expect(restored.title).toBe('Original Case Title');
  });
  it('counts as blockers of a test plan only the open critical/high bugs of its runs and of the cases they tested', async () => {
    const owner = await ctx.signUp('Owner', 'qa-owner@veriqa.test');
    const http = () => ctx.http();
    const post = (url: string, body: object) =>
      http().post(url).set('Cookie', owner.cookie).send(body);
    const pid = (
      await post(`/workspaces/${owner.workspaceId}/projects`, {
        key: 'REL',
        name: 'Release',
      }).expect(201)
    ).body.data.id as string;
    const caseId = async (title: string) =>
      (await post(`/projects/${pid}/test-cases`, { title }).expect(201)).body
        .data.id as string;
    const a = await caseId('Checkout');
    const b = await caseId('Refund');
    const planId = async (name: string) =>
      (await post(`/projects/${pid}/test-plans`, { name }).expect(201)).body
        .data.id as string;
    const [planA, planB, planC] = [
      await planId('A'),
      await planId('B'),
      await planId('C'),
    ];
    const runFor = async (plan: string, ids: string[]) => {
      const run = (
        await post(`/projects/${pid}/runs`, {
          name: 'Run',
          environment: 'staging',
          caseIds: ids,
        }).expect(201)
      ).body.data as { id: string };
      await post(`/projects/${pid}/test-plans/${plan}/runs`, {
        runIds: [run.id],
      }).expect((r) => expect(r.status).toBeLessThan(300));
      return run.id;
    };
    await runFor(planA, [a]);
    const runB = await runFor(planB, [b]);
    const [resultB] = (
      await http()
        .get(`/projects/${pid}/runs/${runB}/results`)
        .set('Cookie', owner.cookie)
        .expect(200)
    ).body.data as { id: string }[];

    const bug = async (body: object) =>
      (await post(`/projects/${pid}/bugs`, body).expect(201)).body.data
        .id as string;
    await bug({ title: 'Card declined', severity: 'critical', testCaseId: a }); // A, by case
    await bug({
      title: 'Refund stuck',
      severity: 'high',
      resultId: resultB.id,
    }); // B, from its run
    await bug({ title: 'Unrelated', severity: 'critical' }); // no plan
    await bug({ title: 'Typo', severity: 'low', testCaseId: a }); // not a blocker
    const fixed = await bug({
      title: 'Fixed',
      severity: 'critical',
      testCaseId: a,
    });
    await http()
      .patch(`/projects/${pid}/bugs/${fixed}`)
      .set('Cookie', owner.cookie)
      .send({ status: 'resolved' })
      .expect(200);

    const plans = (
      await http()
        .get(`/projects/${pid}/test-plans?pageSize=10`)
        .set('Cookie', owner.cookie)
        .expect(200)
    ).body.data as {
      items: Array<{
        id: string;
        stats: { blockerBugs: number; readiness: string; runCount: number };
      }>;
    };
    const stats = (id: string) => plans.items.find((p) => p.id === id)!.stats;
    expect(stats(planA)).toMatchObject({
      blockerBugs: 1,
      readiness: 'blocked',
    });
    expect(stats(planB)).toMatchObject({
      blockerBugs: 1,
      readiness: 'blocked',
    });
    // no runs and no blockers of its own: not blocked by the project's other bugs
    expect(stats(planC)).toMatchObject({
      blockerBugs: 0,
      runCount: 0,
      readiness: 'at_risk',
    });
  });
});
