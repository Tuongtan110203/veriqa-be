import { sql } from 'drizzle-orm';
import { reportSystemEvent } from '../src/common/system-events';
import { sepayConfig, type SepayConfig } from '../src/config/sepay.config';
import { totpCode, totpStep } from '../src/modules/security/totp';
import { PlanLimitsService } from '../src/modules/workspaces/services/plan-limits.service';
import { createTestApp, type ErrorBody, TEST_PASSWORD } from './test-app';

jest.setTimeout(90_000);

/** Running Veriqa alone: alerts and digest, system errors, discount codes, a workspace's own limits, announcements. */
describe('Admin operations (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  let sepay: SepayConfig;
  let savedSepay: SepayConfig;

  beforeAll(async () => {
    t = await createTestApp();
    sepay = t.app.get<SepayConfig>(sepayConfig.KEY);
    savedSepay = { ...sepay };
  });
  afterAll(async () => {
    Object.assign(sepay, savedSepay);
    t.app.get(PlanLimitsService).enabled = false;
    await t.app.close();
  });
  beforeEach(async () => {
    await t.reset();
    t.mailer.sent.length = 0;
    t.app.get(PlanLimitsService).enabled = false;
    Object.assign(sepay, {
      bankCode: 'TPB',
      bankAccount: '0123456789',
      accountName: 'VERIQA',
      webhookApiKey: 'sepay-secret-key',
      apiToken: '',
      allowSandbox: true,
    });
  });

  const code = (res: { body: unknown }) => (res.body as ErrorBody).error.code;
  const settle = () => new Promise((r) => setTimeout(r, 150));
  /** Waits for what is written in the background; the check after it says what is missing. */
  const until = async (done: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 200 && !(await done()); i++)
      await new Promise((r) => setTimeout(r, 25));
  };
  const events = async () =>
    Number(
      (await t.db.execute(sql`select count(*) as n from system_events`)).rows[0]
        .n,
    );

  async function setup() {
    const boss = await t.signUp('Boss', 'boss@veriqa.test');
    const ann = await t.signUp('Ann', 'ann@veriqa.test', 'Ann Shop');
    await t.db.execute(
      sql`update users set is_platform_admin = true where id = ${boss.userId}`,
    );
    const step1 = await t
      .http()
      .post('/admin/auth/login')
      .send({ email: 'boss@veriqa.test', password: TEST_PASSWORD })
      .expect(200);
    const { ticket, secret } = step1.body.data as {
      ticket: string;
      secret: string;
    };
    const done = await t
      .http()
      .post('/admin/auth/mfa')
      .send({ ticket, code: totpCode(secret, totpStep()) })
      .expect(200);
    const admin = ([] as string[])
      .concat(done.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('veriqa_admin_session='))!
      .split(';')[0];
    const as = (
      method: 'get' | 'post' | 'put' | 'patch' | 'delete',
      path: string,
    ) => t.http()[method](`/admin${path}`).set('Cookie', admin);
    const product = (
      method: 'get' | 'post',
      path: string,
      who: { cookie: string } = ann,
    ) => t.http()[method](path).set('Cookie', who.cookie);
    t.mailer.sent.length = 0;
    return { boss, ann, as, product };
  }

  it('keeps the alert and digest settings, and only admins reach them', async () => {
    const { as, ann } = await setup();
    await t.http().get('/admin/ops').set('Cookie', ann.cookie).expect(401);

    const first = await as('get', '/ops').expect(200);
    expect(first.body.data.settings).toMatchObject({
      digest: { enabled: true, hour: 8 },
      alerts: { payment: true, aiCost: { usdPerDay: 5 } },
    });
    const next = {
      ...first.body.data.settings,
      digest: { enabled: false, hour: 7 },
    };
    next.alerts.errors.perTenMinutes = 3;
    await as('put', '/ops/settings').send(next).expect(200);
    expect((await as('get', '/ops').expect(200)).body.data.settings).toEqual(
      next,
    );
    // checked, nested too
    const bad = structuredClone(next);
    bad.digest.hour = 24;
    expect(code(await as('put', '/ops/settings').send(bad).expect(400))).toBe(
      'VALIDATION_FAILED',
    );
  });

  it('writes the daily digest and emails it to you or to every admin', async () => {
    const { as } = await setup();
    await t.db.execute(sql`
      insert into billing_orders (workspace_id, created_by, order_code, plan, cycle, editors_billed, amount_vnd, status, provider)
      select id, created_by, 555001, 'team', 'monthly', 1, 29000, 'pending', 'sepay' from workspaces limit 1`);
    const preview = await as('get', '/ops/digest').expect(200);
    expect(preview.body.data.numbers).toMatchObject({
      newUsers: 2,
      pendingOrders: 1,
    });
    expect((preview.body.data.notes as string[]).join(' ')).toContain(
      '1 order not paid',
    );

    await as('post', '/ops/digest/send').send({}).expect(200);
    expect(t.mailer.sent.map((m) => m.to)).toEqual(['boss@veriqa.test']);
    expect(t.mailer.sent[0].subject).toContain('Veriqa daily digest');
    expect(t.mailer.sent[0].text).toContain('New sign-ups: 2');

    await as('post', '/ops/digest/send').send({ everyone: true }).expect(200);
    const recent = (await as('get', '/ops').expect(200)).body.data.recent as {
      kind: string;
    }[];
    expect(recent[0].kind).toBe('digest');
  });

  it('alerts the admins about money no order matched, payments, errors and password guessing — once', async () => {
    const { as, ann, product } = await setup();
    // money that matches no order
    await t
      .http()
      .post('/webhooks/sepay')
      .set('Authorization', 'Apikey sepay-secret-key')
      .send({ transferType: 'in', transferAmount: 29000, content: 'hello' })
      .expect(200);
    await until(() => t.mailer.sent.length > 0);
    expect(t.mailer.sent[0]?.subject).toContain('matched no order');

    // a real payment
    const order = (
      await product('post', `/workspaces/${ann.workspaceId}/billing/checkout`)
        .send({ plan: 'team', cycle: 'monthly' })
        .expect(201)
    ).body.data as { orderCode: number; amountVnd: number };
    await t
      .http()
      .post('/webhooks/sepay')
      .set('Authorization', 'Apikey sepay-secret-key')
      .send({
        transferType: 'in',
        transferAmount: order.amountVnd,
        content: `VQ${order.orderCode}`,
      })
      .expect(200);
    const paid = () =>
      t.mailer.sent.some((m) => m.subject.includes('Ann Shop paid'));
    await until(paid);
    expect(paid()).toBe(true);

    // a webhook refused is a system event
    await t
      .http()
      .post('/webhooks/sepay')
      .set('Authorization', 'Apikey wrong')
      .send({})
      .expect(401);

    // a burst of server errors and someone guessing passwords
    for (let i = 0; i < 10; i++)
      reportSystemEvent({ kind: 'http', message: `boom ${i}` });
    await t.db.execute(sql`
      insert into audit_log (actor_type, action, metadata)
      select 'anonymous', 'auth.login.failed', jsonb_build_object('ip', '6.6.6.6', 'actorEmail', 'ann@veriqa.test')
      from generate_series(1, 20)`);
    await until(async () => (await events()) >= 11); // the webhook and ten errors
    t.mailer.sent.length = 0;
    await as('post', '/ops/checks').expect(200);
    const subjects = t.mailer.sent.map((m) => m.subject);
    expect(
      subjects.some((s) => s.includes('server errors in 10 minutes')),
    ).toBe(true);
    expect(
      subjects.some((s) => s.includes('failed sign-ins from 6.6.6.6')),
    ).toBe(true);
    // not again within the quiet hours
    t.mailer.sent.length = 0;
    await as('post', '/ops/checks').expect(200);
    expect(t.mailer.sent).toHaveLength(0);

    // switched off: nothing
    const s = (await as('get', '/ops').expect(200)).body.data.settings;
    s.alerts.unmatchedPayment = false;
    await as('put', '/ops/settings').send(s).expect(200);
    await t
      .http()
      .post('/webhooks/sepay')
      .set('Authorization', 'Apikey sepay-secret-key')
      .send({ transferType: 'in', transferAmount: 1, content: 'other' })
      .expect(200);
    await settle();
    expect(t.mailer.sent).toHaveLength(0);
  });

  it('lists what went wrong on the server, by kind, with a summary', async () => {
    const { as } = await setup();
    reportSystemEvent({
      kind: 'mail',
      message: 'Email to x@y.z not sent: timeout',
      details: { to: 'x@y.z' },
    });
    reportSystemEvent({ kind: 'job', message: 'AI quota used up' });
    reportSystemEvent({ kind: 'job', message: 'AI quota used up' });
    await t
      .http()
      .post('/webhooks/sepay')
      .set('Authorization', 'Apikey wrong')
      .send({})
      .expect(401);
    await until(async () => (await events()) >= 4);

    const all = await as('get', '/errors').expect(200);
    expect(all.body.meta).toMatchObject({ total: 4, more: false });
    const jobs = await as('get', '/errors?kind=job').expect(200);
    expect(jobs.body.data).toHaveLength(2);
    const mail = await as('get', '/errors?q=x@y.z').expect(200);
    expect(mail.body.data[0]).toMatchObject({ kind: 'mail' });
    const hook = (await as('get', '/errors?kind=webhook').expect(200)).body
      .data[0] as { details: { path: string; status: number } };
    expect(hook.details).toMatchObject({
      path: '/webhooks/sepay',
      status: 401,
    });
    await as('get', '/errors?kind=nope').expect(400);

    const summary = (await as('get', '/errors/summary').expect(200)).body.data;
    expect(summary.totals).toEqual(
      expect.arrayContaining([{ kind: 'job', day: 2, week: 2 }]),
    );
    expect(summary.top[0]).toMatchObject({ message: 'AI quota used up', n: 2 });
  });

  it('runs discount codes from creation to a free order', async () => {
    const { as, ann, product } = await setup();
    const checkout = (body: object) =>
      product('post', `/workspaces/${ann.workspaceId}/billing/checkout`).send(
        body,
      );
    const preview = (body: object) =>
      product('post', `/workspaces/${ann.workspaceId}/billing/coupon`).send(
        body,
      );

    const half = await as('post', '/coupons')
      .send({
        code: 'launch50',
        percentOff: 50,
        plans: ['team'],
        note: 'launch',
      })
      .expect(201);
    expect(half.body.data).toMatchObject({ code: 'LAUNCH50', redemptions: 0 });
    expect(
      code(
        await as('post', '/coupons')
          .send({ code: 'LAUNCH50', percentOff: 10 })
          .expect(409),
      ),
    ).toBe('COUPON_EXISTS');
    await as('post', '/coupons')
      .send({ code: 'BOTH', percentOff: 10, amountOffVnd: 5000 })
      .expect(400);
    await as('post', '/coupons').send({ code: 'NONE' }).expect(400);
    await as('post', '/coupons')
      .send({ code: 'a', percentOff: 10 })
      .expect(400);

    // checked before checkout
    expect(
      (
        await preview({
          code: ' launch50 ',
          plan: 'team',
          cycle: 'monthly',
        }).expect(200)
      ).body.data,
    ).toMatchObject({ priceVnd: 29000, discountVnd: 14500, amountVnd: 14500 });
    const other = await preview({
      code: 'LAUNCH50',
      plan: 'business',
      cycle: 'monthly',
    }).expect(422);
    expect(code(other)).toBe('COUPON_INVALID');
    expect(
      code(
        await preview({ code: 'NOPE', plan: 'team', cycle: 'monthly' }).expect(
          422,
        ),
      ),
    ).toBe('COUPON_INVALID');

    // used at checkout: the order costs less, the code counts when paid
    const order = (
      await checkout({
        plan: 'team',
        cycle: 'monthly',
        coupon: 'launch50',
      }).expect(201)
    ).body.data as {
      orderCode: number;
      amountVnd: number;
    };
    expect(order.amountVnd).toBe(14500);
    await t
      .http()
      .post('/webhooks/sepay')
      .set('Authorization', 'Apikey sepay-secret-key')
      .send({
        transferType: 'in',
        transferAmount: 14500,
        content: `VQ${order.orderCode}`,
      })
      .expect(200);
    const listed = (await as('get', '/coupons').expect(200)).body.data as {
      code: string;
      redemptions: number;
      revenueVnd: number;
      discountVnd: number;
    }[];
    expect(listed.find((c) => c.code === 'LAUNCH50')).toMatchObject({
      redemptions: 1,
      revenueVnd: 14500,
      discountVnd: 14500,
    });

    // 100 % off, once: the plan starts without paying
    await as('post', '/coupons')
      .send({ code: 'FREEMONTH', percentOff: 100, maxRedemptions: 1 })
      .expect(201);
    const free = (
      await checkout({
        plan: 'business',
        cycle: 'monthly',
        coupon: 'FREEMONTH',
      }).expect(201)
    ).body.data as {
      status: string;
      amountVnd: number;
    };
    expect(free).toMatchObject({ status: 'paid', amountVnd: 0 });
    const billing = await product(
      'get',
      `/workspaces/${ann.workspaceId}/billing`,
    ).expect(200);
    expect(billing.body.data.plan).toBe('business');
    // the overview counts it as monthly recurring revenue, and shows what needs an admin
    const overview = (await as('get', '/overview?days=7').expect(200)).body
      .data;
    expect(overview.totals).toMatchObject({
      mrrVnd: 59000,
      workspacesPaying: 1,
    });
    expect(overview.attention).toMatchObject({
      supportWaiting: 0,
      ordersPending: 0,
    });
    expect(
      code(
        await preview({
          code: 'FREEMONTH',
          plan: 'team',
          cycle: 'monthly',
        }).expect(422),
      ),
    ).toBe('COUPON_INVALID');

    // turned off
    const id = listed.find((c) => c.code === 'LAUNCH50') as unknown as {
      id: string;
    };
    await as('patch', `/coupons/${id.id}`).send({ active: false }).expect(200);
    await preview({ code: 'LAUNCH50', plan: 'team', cycle: 'monthly' }).expect(
      422,
    );
    await as('patch', '/coupons/00000000-0000-4000-8000-000000000000')
      .send({ active: true })
      .expect(404);
  });

  it('gives a workspace its own limits, which the product follows', async () => {
    const { as, ann, product } = await setup();
    t.app.get(PlanLimitsService).enabled = true;
    const create = (key: string) =>
      product('post', `/workspaces/${ann.workspaceId}/projects`).send({
        name: `P ${key}`,
        key,
      });

    await create('ONE').expect(201);
    // Free = 1 project
    await create('TWO').expect(403);

    const ws = await as('put', `/workspaces/${ann.workspaceId}/limits`)
      .send({ projects: 3, aiTurnsPerMonth: null })
      .expect(200);
    expect(ws.body.data.limits).toMatchObject({
      projects: 3,
      aiTurnsPerMonth: null,
    });
    expect(ws.body.data.planLimits.projects).toBe(1);
    await create('TWO').expect(201);
    const billing = await product(
      'get',
      `/workspaces/${ann.workspaceId}/billing`,
    ).expect(200);
    expect(billing.body.data.limits).toMatchObject({
      projects: 3,
      aiTurnsPerMonth: null,
    });
    expect(billing.body.data.usage.ai.turnsLimit).toBeNull();

    await as('put', `/workspaces/${ann.workspaceId}/limits`)
      .send({ projects: -1 })
      .expect(400);
    // back to the plan
    await as('put', `/workspaces/${ann.workspaceId}/limits`)
      .send({})
      .expect(200);
    await create('THREE').expect(403);
  });

  it('shows announcements to everyone or to one workspace until they end', async () => {
    const { as, ann, product } = await setup();
    const bob = await t.signUp('Bob', 'bob@veriqa.test');
    const all = await as('post', '/announcements')
      .send({
        title: 'Maintenance tonight',
        body: '22:00–22:30',
        tone: 'warning',
        linkUrl: '/status',
        linkLabel: 'Status',
      })
      .expect(201);
    await as('post', '/announcements')
      .send({ title: 'Just for Ann', workspaceId: ann.workspaceId })
      .expect(201);
    await as('post', '/announcements')
      .send({
        title: 'Later',
        startsAt: new Date(Date.now() + 3600_000).toISOString(),
      })
      .expect(201);
    await as('post', '/announcements')
      .send({ title: 'Bad', linkUrl: 'http://evil.test' })
      .expect(400);
    await as('post', '/announcements')
      .send({
        title: 'Backwards',
        endsAt: new Date(Date.now() - 1000).toISOString(),
      })
      .expect(400);

    const forAnn = (await product('get', '/announcements').expect(200)).body
      .data as { title: string }[];
    expect(forAnn.map((a) => a.title).sort()).toEqual([
      'Just for Ann',
      'Maintenance tonight',
    ]);
    const forBob = (await product('get', '/announcements', bob).expect(200))
      .body.data as { title: string }[];
    expect(forBob.map((a) => a.title)).toEqual(['Maintenance tonight']);
    await t.http().get('/announcements').expect(401);

    await as('post', `/announcements/${all.body.data.id as string}/end`).expect(
      200,
    );
    expect(
      (await product('get', '/announcements', bob).expect(200)).body.data,
    ).toEqual([]);
    expect(
      (await as('get', '/announcements').expect(200)).body.meta.total,
    ).toBe(3);
    await as('delete', `/announcements/${all.body.data.id as string}`).expect(
      204,
    );
    await as('delete', `/announcements/${all.body.data.id as string}`).expect(
      404,
    );
  });
});
