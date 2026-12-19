import { sepayConfig, type SepayConfig } from '../src/config/sepay.config';
import {
  SepayClient,
  type SepayMatch,
} from '../src/modules/workspaces/sepay-client';
import { createTestApp, TEST_PASSWORD } from './test-app';

describe('SePay VietQR Billing (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let cfg: SepayConfig;
  let savedCfg: SepayConfig;
  let nextMatch: SepayMatch = { matched: false };

  const fakeSepay: SepayClient = {
    findMatchingPayment() {
      return Promise.resolve(nextMatch);
    },
  };

  beforeAll(async () => {
    ctx = await createTestApp((b) =>
      b.overrideProvider(SepayClient).useValue(fakeSepay),
    );
    cfg = ctx.app.get<SepayConfig>(sepayConfig.KEY);
    savedCfg = { ...cfg };
  });

  afterAll(async () => {
    Object.assign(cfg, savedCfg);
    await ctx.app.close();
  });

  beforeEach(async () => {
    await ctx.reset();
    Object.assign(cfg, {
      bankCode: 'TPB',
      bankAccount: '',
      accountName: '',
      webhookApiKey: '',
      apiToken: '',
      allowSandbox: true,
    });
    nextMatch = { matched: false };
  });

  it('supports sandbox checkout + simulated payment when SePay keys are unset', async () => {
    const owner = await ctx.signUp('Owner', 'owner@veriqa.test');

    const checkout = await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/billing/checkout`)
      .set('Cookie', owner.cookie)
      .send({ plan: 'team', cycle: 'monthly' })
      .expect(201);

    const order = checkout.body.data as {
      orderCode: number;
      amountVnd: number;
      status: string;
    };
    expect(order.status).toBe('pending');
    expect(order.amountVnd).toBe(29_000);

    const synced = await ctx
      .http()
      .post(
        `/workspaces/${owner.workspaceId}/billing/orders/${order.orderCode}/sync`,
      )
      .set('Cookie', owner.cookie)
      .send({ simulate: true })
      .expect(200);
    expect((synced.body.data as { status: string }).status).toBe('paid');

    const overview = await ctx
      .http()
      .get(`/workspaces/${owner.workspaceId}/billing`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(overview.body.data).toMatchObject({
      plan: 'team',
      planCycle: 'monthly',
      sandboxAvailable: true,
    });
  });

  it('generates TPBank VietQR, verifies SePay Apikey webhook idempotently, and supports API sync', async () => {
    Object.assign(cfg, {
      bankCode: 'TPB',
      bankAccount: '01234567890',
      accountName: 'NGUYEN VAN A',
      webhookApiKey: 'sepay-secret-key',
      apiToken: 'sepay-user-token',
    });

    const owner = await ctx.signUp('Owner', 'owner@veriqa.test');
    const inv = await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .send({ email: 'mem@veriqa.test', role: 'member' })
      .expect(201);
    const token = new URL(
      (inv.body.data as { inviteUrl: string }).inviteUrl,
    ).searchParams.get('token')!;
    const joined = await ctx
      .http()
      .post('/auth/register')
      .send({
        name: 'Mem',
        email: 'mem@veriqa.test',
        password: TEST_PASSWORD,
        invitationToken: token,
      })
      .expect(201);
    const memCookie = ([] as string[])
      .concat(joined.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('veriqa_session='))!
      .split(';')[0];

    await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/billing/checkout`)
      .set('Cookie', memCookie)
      .send({ plan: 'business', cycle: 'annual' })
      .expect(403);

    const checkout = await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/billing/checkout`)
      .set('Cookie', owner.cookie)
      .send({ plan: 'business', cycle: 'annual' })
      .expect(201);

    const order = checkout.body.data as {
      orderCode: number;
      editorsBilled: number;
      amountVnd: number;
      qrCode: string;
    };
    expect(order.editorsBilled).toBe(2); // owner + member, recorded only
    // flat per workspace: 5 editors pay the same as 1
    expect(order.amountVnd).toBe(59_000 * 10);
    expect(order.qrCode).toContain(
      'https://img.vietqr.io/image/TPB-01234567890',
    );
    expect(order.qrCode).toContain(`VQ${order.orderCode}`);

    // Bad webhook key -> 401
    await ctx
      .http()
      .post('/webhooks/sepay')
      .set('Authorization', 'Apikey wrong')
      .send({
        transferType: 'in',
        transferAmount: order.amountVnd,
        content: `VQ${order.orderCode}`,
      })
      .expect(401);

    // Underpaid or outgoing -> ignored
    const underpaid = await ctx
      .http()
      .post('/webhooks/sepay')
      .set('Authorization', 'Apikey sepay-secret-key')
      .send({
        transferType: 'in',
        transferAmount: 1000,
        content: `VQ${order.orderCode}`,
      })
      .expect(200);
    expect(underpaid.body.data).toEqual({ success: true, activated: false });

    // Valid webhook -> activates Business annual plan
    const wh1 = await ctx
      .http()
      .post('/webhooks/sepay')
      .set('Authorization', 'Apikey sepay-secret-key')
      .send({
        gateway: 'TPBank',
        transferType: 'in',
        transferAmount: order.amountVnd,
        content: `CHUYEN TIEN VQ${order.orderCode} VERIQA`,
      })
      .expect(200);
    expect(wh1.body.data).toEqual({ success: true, activated: true });

    // Idempotent duplicate webhook
    const wh2 = await ctx
      .http()
      .post('/webhooks/sepay')
      .set('Authorization', 'Apikey sepay-secret-key')
      .send({
        transferType: 'in',
        transferAmount: order.amountVnd,
        content: `VQ${order.orderCode}`,
      })
      .expect(200);
    expect(wh2.body.data).toEqual({ success: true, activated: false });

    const overview = await ctx
      .http()
      .get(`/workspaces/${owner.workspaceId}/billing`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(overview.body.data).toMatchObject({
      plan: 'business',
      planCycle: 'annual',
      billingAvailable: true,
      bank: {
        bankCode: 'TPB',
        bankAccount: '01234567890',
        accountName: 'NGUYEN VAN A',
      },
    });
  });
});
