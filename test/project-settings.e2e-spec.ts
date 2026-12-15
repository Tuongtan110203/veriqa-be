import { createTestApp } from './test-app';

describe('Project custom statuses (e2e)', () => {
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

  it('returns default custom statuses and updates them', async () => {
    const owner = await ctx.signUp('Owner', 'status-owner@veriqa.test');
    const p = (
      await ctx
        .http()
        .post(`/workspaces/${owner.workspaceId}/projects`)
        .set('Cookie', owner.cookie)
        .send({ key: 'STS', name: 'Status Project' })
        .expect(201)
    ).body.data as { id: string };

    const getRes = await ctx
      .http()
      .get(`/projects/${p.id}/custom-statuses`)
      .set('Cookie', owner.cookie)
      .expect(200);

    const initial = getRes.body.data as {
      passed: string[];
      failed: string[];
      skipped: string[];
    };
    expect(initial.passed).toContain('Expected behaviour');
    expect(initial.failed).toContain('Known issue');
    expect(initial.skipped).toContain('Blocked');

    const putRes = await ctx
      .http()
      .put(`/projects/${p.id}/custom-statuses`)
      .set('Cookie', owner.cookie)
      .send({
        passed: ['Verified in Prod'],
        failed: ['Regression Bug', 'Flaky Env'],
        skipped: ['Blocked by API'],
      })
      .expect(200);

    const updated = putRes.body.data as {
      passed: string[];
      failed: string[];
      skipped: string[];
    };
    expect(updated.passed).toEqual(['Verified in Prod']);
    expect(updated.failed).toEqual(['Regression Bug', 'Flaky Env']);
    expect(updated.skipped).toEqual(['Blocked by API']);
  });
});
