import { sepayConfig, type SepayConfig } from '../src/config/sepay.config';
import { PlanLimitsService } from '../src/modules/workspaces/services/plan-limits.service';
import { createTestApp, TEST_PASSWORD } from './test-app';

describe('Hard Plan Limit Enforcement (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let limits: PlanLimitsService;
  let sepayCfg: SepayConfig;
  let savedSepay: SepayConfig;

  beforeAll(async () => {
    ctx = await createTestApp();
    limits = ctx.app.get(PlanLimitsService);
    sepayCfg = ctx.app.get<SepayConfig>(sepayConfig.KEY);
    savedSepay = { ...sepayCfg };
  });

  afterAll(async () => {
    limits.enabled = false;
    Object.assign(sepayCfg, savedSepay);
    await ctx.app.close();
  });

  beforeEach(async () => {
    await ctx.reset();
    limits.enabled = true;
    Object.assign(sepayCfg, {
      bankAccount: '',
      webhookApiKey: '',
      apiToken: '',
      allowSandbox: true,
    });
  });

  it('enforces Free project limit (1 active) and allows more after upgrading to Team', async () => {
    const owner = await ctx.signUp('Owner', 'owner@veriqa.test');

    const p1 = await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'P1', name: 'Project One' })
      .expect(201);
    const p1Id = (p1.body.data as { id: string }).id;

    // 2nd active project on Free -> 403 PLAN_LIMIT_REACHED
    const blocked = await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'P2', name: 'Project Two' })
      .expect(403);
    expect((blocked.body as { error: { code: string } }).error.code).toBe(
      'PLAN_LIMIT_REACHED',
    );

    // Archiving p1 frees the active slot
    await ctx
      .http()
      .post(`/projects/${p1Id}/archive`)
      .set('Cookie', owner.cookie)
      .expect(200);

    await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'P2', name: 'Project Two' })
      .expect(201);

    // Restoring p1 while P2 is active -> blocked on Free
    await ctx
      .http()
      .post(`/projects/${p1Id}/restore`)
      .set('Cookie', owner.cookie)
      .expect(403);

    // Upgrade to Team via SePay sandbox checkout -> restoring p1 now succeeds
    const co = await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/billing/checkout`)
      .set('Cookie', owner.cookie)
      .send({ plan: 'team', cycle: 'monthly' })
      .expect(201);
    const orderCode = (co.body.data as { orderCode: number }).orderCode;
    await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/billing/orders/${orderCode}/sync`)
      .set('Cookie', owner.cookie)
      .send({ simulate: true })
      .expect(200);

    await ctx
      .http()
      .post(`/projects/${p1Id}/restore`)
      .set('Cookie', owner.cookie)
      .expect(200);
  });

  it('enforces Free editor limit (3) while allowing free Viewers, and blocks test case bulk import > 300', async () => {
    const owner = await ctx.signUp('Owner', 'owner@veriqa.test');

    const inviteAndJoin = async (email: string, role: string) => {
      const res = await ctx
        .http()
        .post(`/workspaces/${owner.workspaceId}/invitations`)
        .set('Cookie', owner.cookie)
        .send({ email, role })
        .expect(201);
      const token = new URL(
        (res.body.data as { inviteUrl: string }).inviteUrl,
      ).searchParams.get('token')!;
      const joined = await ctx
        .http()
        .post('/auth/register')
        .send({
          name: email.split('@')[0],
          email,
          password: TEST_PASSWORD,
          invitationToken: token,
        })
        .expect(201);
      const me = await ctx
        .http()
        .get('/me')
        .set(
          'Cookie',
          ([] as string[])
            .concat(joined.headers['set-cookie'] ?? [])
            .find((c) => c.startsWith('veriqa_session='))!
            .split(';')[0],
        )
        .expect(200);
      return (me.body.data as { user: { id: string } }).user.id;
    };

    // Owner (1) + 2 editors = 3 (Free max)
    await inviteAndJoin('e2@veriqa.test', 'member');
    await inviteAndJoin('e3@veriqa.test', 'admin');

    // 4th editor invite -> 403 PLAN_LIMIT_REACHED
    const over = await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .send({ email: 'e4@veriqa.test', role: 'member' })
      .expect(403);
    expect((over.body as { error: { code: string } }).error.code).toBe(
      'PLAN_LIMIT_REACHED',
    );

    // Inviting a Viewer is free and allowed!
    const viewerId = await inviteAndJoin('v1@veriqa.test', 'viewer');

    // Promoting viewer -> member while at 3 editors -> 403 PLAN_LIMIT_REACHED
    await ctx
      .http()
      .patch(`/workspaces/${owner.workspaceId}/members/${viewerId}`)
      .set('Cookie', owner.cookie)
      .send({ role: 'member' })
      .expect(403);

    // Test case quota (>300 on Free)
    const p1 = await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'TC', name: 'Test Limit' })
      .expect(201);
    const pid = (p1.body.data as { id: string }).id;

    await expect(
      limits.assertTestCaseSlots(owner.workspaceId, 301),
    ).rejects.toMatchObject({ code: 'PLAN_LIMIT_REACHED' });

    await expect(
      limits.assertAiTurnAllowed(owner.workspaceId, 'explorer'),
    ).resolves.toBeUndefined();

    // Verify 1 test case succeeds
    const tcRes = await ctx
      .http()
      .post(`/projects/${pid}/test-cases`)
      .set('Cookie', owner.cookie)
      .send({ title: 'Within quota' })
      .expect(201);
    const tcId = (tcRes.body.data as { id: string }).id;

    // Start 14-day Business trial -> unblocks 2nd project, 2nd trial returns 409
    const trial = await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/billing/trial`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(trial.body.data).toMatchObject({
      plan: 'business',
      planCycle: 'trial',
      trialAvailable: false,
    });
    await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/billing/trial`)
      .set('Cookie', owner.cookie)
      .expect(409);

    await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'P2', name: 'Unlocked By Trial' })
      .expect(201);

    // Public read-only run share link
    const runRes = await ctx
      .http()
      .post(`/projects/${pid}/runs`)
      .set('Cookie', owner.cookie)
      .send({ name: 'Smoke Share', environment: 'staging', caseIds: [tcId] })
      .expect(201);
    const runId = (runRes.body.data as { id: string }).id;

    const shared = await ctx
      .http()
      .post(`/projects/${pid}/runs/${runId}/share`)
      .set('Cookie', owner.cookie)
      .expect(200);
    const shareToken = (shared.body.data as { token: string }).token;

    const pub = await ctx
      .http()
      .get(`/public/runs/${encodeURIComponent(shareToken)}`)
      .expect(200);
    expect(pub.body.data).toMatchObject({
      project: { key: 'TC', name: 'Test Limit' },
      run: { id: runId, name: 'Smoke Share' },
    });

    await ctx.http().get('/public/runs/bad.token').expect(404);
  });
});
