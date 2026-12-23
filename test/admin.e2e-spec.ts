import { sql } from 'drizzle-orm';
import { totpCode, totpStep } from '../src/modules/security/totp';
import {
  createTestApp,
  type ErrorBody,
  sessionCookie,
  TEST_PASSWORD,
} from './test-app';

jest.setTimeout(60_000);

/** The admin site's API: only platform admins, with their own session; every change is logged. */
describe('Platform admin (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.app.close();
  });
  beforeEach(async () => {
    await t.reset();
  });

  const makeAdmin = (userId: string) =>
    t.db.execute(
      sql`update users set is_platform_admin = true where id = ${userId}`,
    );
  const adminCookie = (res: { headers: Record<string, unknown> }) => {
    const raw = ([] as string[]).concat(
      (res.headers['set-cookie'] as string[] | undefined) ?? [],
    );
    return raw
      .find((c) => c.startsWith('veriqa_admin_session='))!
      .split(';')[0];
  };
  /** Password, then (first time) set up the app with the returned key, then the code: the admin cookie. */
  async function signInAdmin(email: string) {
    const step1 = await t
      .http()
      .post('/admin/auth/login')
      .send({ email, password: TEST_PASSWORD })
      .expect(200);
    const { ticket, secret, mfa } = step1.body.data as {
      ticket: string;
      secret?: string;
      mfa: string;
    };
    expect(mfa).toBe('setup');
    const done = await t
      .http()
      .post('/admin/auth/mfa')
      .send({ ticket, code: totpCode(secret!, totpStep()) })
      .expect(200);
    return {
      cookie: adminCookie(done),
      secret: secret!,
      recovery: done.body.data.recoveryCodes as string[],
    };
  }

  async function setup() {
    const boss = await t.signUp('Boss', 'boss@veriqa.test');
    const ann = await t.signUp('Ann', 'ann@veriqa.test');
    await makeAdmin(boss.userId);
    const admin = (await signInAdmin('boss@veriqa.test')).cookie;
    const as = (
      method: 'get' | 'post' | 'put' | 'patch' | 'delete',
      path: string,
    ) => t.http()[method](`/admin${path}`).set('Cookie', admin);
    return { boss, ann, admin, as };
  }
  const code = (res: { body: unknown }) => (res.body as ErrorBody).error.code;

  it('lets only platform admins in, with a cookie of their own that the product does not accept', async () => {
    const ann = await t.signUp('Ann', 'ann@veriqa.test');
    // not an admin: the same answer as a wrong password
    const refused = await t
      .http()
      .post('/admin/auth/login')
      .send({ email: 'ann@veriqa.test', password: TEST_PASSWORD })
      .expect(401);
    expect(code(refused)).toBe('INVALID_CREDENTIALS');
    // a product session never opens the admin API
    await t.http().get('/admin/overview').set('Cookie', ann.cookie).expect(401);
    await t.http().get('/admin/overview').expect(401);

    await makeAdmin(ann.userId);
    const admin = (await signInAdmin('ann@veriqa.test')).cookie;
    await t.http().get('/admin/overview').set('Cookie', admin).expect(200);
    // ... and an admin session is no product session
    await t
      .http()
      .get('/me')
      .set('Cookie', admin.replace('veriqa_admin_session', 'veriqa_session'))
      .expect(401);
    // signing in to the admin site keeps the product session
    await t.http().get('/me').set('Cookie', ann.cookie).expect(200);

    // no longer an admin: out at once
    await makeAdmin(ann.userId);
    await t.db.execute(
      sql`update users set is_platform_admin = false where id = ${ann.userId}`,
    );
    await t.http().get('/admin/overview').set('Cookie', admin).expect(401);
  });

  it('asks every admin for a code from an authenticator app, never twice the same, with recovery codes', async () => {
    const boss = await t.signUp('Boss', 'boss@veriqa.test');
    await makeAdmin(boss.userId);
    const login = () =>
      t
        .http()
        .post('/admin/auth/login')
        .send({ email: 'boss@veriqa.test', password: TEST_PASSWORD })
        .expect(200);
    // step 1 alone gives no cookie
    const first = await login();
    expect(first.headers['set-cookie']).toBeUndefined();
    const { ticket, secret, otpauthUrl } = first.body.data as {
      ticket: string;
      secret: string;
      otpauthUrl: string;
    };
    expect(otpauthUrl).toMatch(
      /^otpauth:\/\/totp\/Veriqa%20Admin:boss%40veriqa\.test\?secret=/,
    );
    // a wrong code during setup keeps it off; the right one turns it on and gives 10 recovery codes
    const wrong = await t
      .http()
      .post('/admin/auth/mfa')
      .send({ ticket, code: '000000' })
      .expect(401);
    expect(code(wrong)).toBe('MFA_INVALID_CODE');
    await t
      .http()
      .post('/admin/auth/mfa')
      .send({ ticket, code: 'abc' })
      .expect(400);
    const step = totpStep();
    const done = await t
      .http()
      .post('/admin/auth/mfa')
      .send({ ticket, code: totpCode(secret, step) })
      .expect(200);
    const recovery = done.body.data.recoveryCodes as string[];
    expect(recovery).toHaveLength(10);
    // the ticket is used up
    expect(
      code(
        await t
          .http()
          .post('/admin/auth/mfa')
          .send({ ticket, code: totpCode(secret, step) })
          .expect(401),
      ),
    ).toBe('MFA_EXPIRED');

    // next time: verify, not setup; the code already used does not work again, the next one does
    const again = await login();
    expect(again.body.data).toEqual({
      mfa: 'verify',
      ticket: expect.any(String),
    });
    const t2 = again.body.data.ticket as string;
    expect(
      code(
        await t
          .http()
          .post('/admin/auth/mfa')
          .send({ ticket: t2, code: totpCode(secret, step) })
          .expect(401),
      ),
    ).toBe('MFA_INVALID_CODE');
    const ok = await t
      .http()
      .post('/admin/auth/mfa')
      .send({ ticket: t2, code: totpCode(secret, step + 1) })
      .expect(200);
    expect(ok.body.data.recoveryCodes).toBeNull();
    const cookie = adminCookie(ok);
    await t.http().get('/admin/overview').set('Cookie', cookie).expect(200);

    // a recovery code works once
    const t3 = (await login()).body.data.ticket as string;
    await t
      .http()
      .post('/admin/auth/mfa')
      .send({ ticket: t3, code: recovery[0].toUpperCase() })
      .expect(200);
    const t4 = (await login()).body.data.ticket as string;
    await t
      .http()
      .post('/admin/auth/mfa')
      .send({ ticket: t4, code: recovery[0] })
      .expect(401);

    // five wrong codes end the ticket
    const t5 = (await login()).body.data.ticket as string;
    for (let i = 0; i < 5; i++)
      await t
        .http()
        .post('/admin/auth/mfa')
        .send({ ticket: t5, code: '111111' })
        .expect(401);
    expect(
      code(
        await t
          .http()
          .post('/admin/auth/mfa')
          .send({ ticket: t5, code: totpCode(secret, totpStep() + 1) })
          .expect(401),
      ),
    ).toBe('MFA_EXPIRED');

    // another admin resets it (lost phone): their admin session ends and the next sign-in sets up again
    const ann = await t.signUp('Ann', 'ann@veriqa.test');
    await makeAdmin(ann.userId);
    const annCookie = (await signInAdmin('ann@veriqa.test')).cookie;
    const reset = await t
      .http()
      .post(`/admin/users/${boss.userId}/reset-mfa`)
      .set('Cookie', annCookie)
      .expect(200);
    expect(reset.body.data.mfaEnabledAt).toBeNull();
    await t.http().get('/admin/overview').set('Cookie', cookie).expect(401);
    expect((await login()).body.data.mfa).toBe('setup');
  });

  it('lists and finds users and workspaces, and counts the platform', async () => {
    const { as, ann } = await setup();
    const overview = (await as('get', '/overview?days=7').expect(200)).body
      .data as {
      totals: { users: number; workspaces: number };
      daily: unknown[];
    };
    expect(overview.totals.users).toBe(2);
    expect(overview.daily).toHaveLength(7);

    const users = await as('get', '/users?q=ann&pageSize=10').expect(200);
    expect(users.body.meta).toMatchObject({ total: 1, page: 1 });
    expect(users.body.data[0]).toMatchObject({ email: 'ann@veriqa.test' });
    const detail = (await as('get', `/users/${ann.userId}`).expect(200)).body
      .data as { workspaces: { id: string; role: string }[] };
    expect(detail.workspaces).toEqual([
      expect.objectContaining({ id: ann.workspaceId, role: 'owner' }),
    ]);
    await as('get', '/users/not-a-uuid').expect(400);
    await as('get', '/users/00000000-0000-4000-8000-000000000000').expect(404);
    await as('get', '/users?pageSize=500').expect(400);

    const ws = await as('get', '/workspaces?q=ann').expect(200);
    expect(ws.body.meta.total).toBeGreaterThanOrEqual(0);
    await as('get', `/workspaces/${ann.workspaceId}`).expect(200);
    for (const path of [
      '/projects',
      '/ai/jobs',
      '/ai/stats',
      '/billing/orders',
      '/activity',
      '/actions',
      '/health',
    ])
      await as('get', path).expect(200);
  });

  it('locks and unlocks an account, signs it out, and keeps one admin', async () => {
    const { as, ann, boss } = await setup();
    await as('post', `/users/${ann.userId}/lock`)
      .send({ reason: 'spam' })
      .expect(200);
    // locked: the product session stops and signing in is refused
    await t.http().get('/me').set('Cookie', ann.cookie).expect(401);
    const login = await t
      .http()
      .post('/auth/login')
      .send({ email: 'ann@veriqa.test', password: TEST_PASSWORD })
      .expect(403);
    expect(code(login)).toBe('ACCOUNT_LOCKED');
    await as('post', `/users/${ann.userId}/unlock`).expect(200);
    await t
      .http()
      .post('/auth/login')
      .send({ email: 'ann@veriqa.test', password: TEST_PASSWORD })
      .expect(200);

    // not on yourself, and never the last admin
    expect(
      code(await as('post', `/users/${boss.userId}/lock`).send({}).expect(409)),
    ).toBe('NOT_ON_YOURSELF');
    await as('put', `/users/${ann.userId}/admin`)
      .send({ isAdmin: 'yes' })
      .expect(400);
    await as('put', `/users/${ann.userId}/admin`)
      .send({ isAdmin: true })
      .expect(200);
    await as('put', `/users/${ann.userId}/admin`)
      .send({ isAdmin: false })
      .expect(200);

    // sign out everywhere
    const again = sessionCookie(
      await t
        .http()
        .post('/auth/login')
        .send({ email: 'ann@veriqa.test', password: TEST_PASSWORD })
        .expect(200),
    );
    await as('post', `/users/${ann.userId}/sign-out`).expect(200);
    await t.http().get('/me').set('Cookie', again).expect(401);

    const log = (await as('get', '/actions').expect(200)).body.data as {
      action: string;
    }[];
    expect(log.map((x) => x.action)).toEqual(
      expect.arrayContaining([
        'user.lock',
        'user.unlock',
        'user.grant_admin',
        'user.revoke_admin',
        'user.sign_out',
      ]),
    );
  });

  it('suspends, restores, re-plans and deletes a workspace', async () => {
    const { as, ann } = await setup();
    await as('post', `/workspaces/${ann.workspaceId}/suspend`)
      .send({ reason: 'unpaid' })
      .expect(200);
    const blocked = await t
      .http()
      .get(`/workspaces/${ann.workspaceId}/members`)
      .set('Cookie', ann.cookie)
      .expect(423);
    expect(code(blocked)).toBe('WORKSPACE_SUSPENDED');
    await as('post', `/workspaces/${ann.workspaceId}/restore`).expect(200);
    await t
      .http()
      .get(`/workspaces/${ann.workspaceId}/members`)
      .set('Cookie', ann.cookie)
      .expect(200);

    await as('patch', `/workspaces/${ann.workspaceId}/plan`)
      .send({ plan: 'gold' })
      .expect(400);
    const planned = (
      await as('patch', `/workspaces/${ann.workspaceId}/plan`)
        .send({
          plan: 'business',
          cycle: 'annual',
          expiresAt: '2027-12-31T00:00:00Z',
        })
        .expect(200)
    ).body.data as { plan: string; planCycle: string };
    expect(planned).toMatchObject({ plan: 'business', planCycle: 'annual' });

    await as('delete', `/workspaces/${ann.workspaceId}`).expect(204);
    await as('get', `/workspaces/${ann.workspaceId}`).expect(404);
  });

  it('views the product as a user with a one-time code, next to the user\u2019s own session', async () => {
    const { as, ann } = await setup();
    const { url } = (
      await as('post', `/users/${ann.userId}/impersonate`).expect(200)
    ).body.data as { url: string };
    const oneTime = new URL(url).searchParams.get('code')!;
    const start = await t
      .http()
      .post('/auth/impersonation')
      .send({ code: oneTime })
      .expect(204);
    const viewing = sessionCookie(start);
    const me = (await t.http().get('/me').set('Cookie', viewing).expect(200))
      .body.data as {
      user: { email: string };
      impersonation: { admin: { email: string } } | null;
    };
    expect(me.user.email).toBe('ann@veriqa.test');
    expect(me.impersonation).toEqual({
      admin: { name: 'Boss', email: 'boss@veriqa.test' },
    });
    // the user's own session still works; the code works once only
    await t.http().get('/me').set('Cookie', ann.cookie).expect(200);
    expect(
      code(
        await t
          .http()
          .post('/auth/impersonation')
          .send({ code: oneTime })
          .expect(400),
      ),
    ).toBe('IMPERSONATION_EXPIRED');
    // ending it ends that session only
    await t
      .http()
      .post('/auth/impersonation/end')
      .set('Cookie', viewing)
      .expect(204);
    await t.http().get('/me').set('Cookie', viewing).expect(401);
    await t.http().get('/me').set('Cookie', ann.cookie).expect(200);
  });

  it('manages members, payment orders, idle admin sessions and old log lines', async () => {
    const { as, ann, boss } = await setup();
    const ws = ann.workspaceId;
    const bob = await t.signUp('Bob', 'bob@veriqa.test');
    await t.db.execute(
      sql`insert into workspace_members (workspace_id, user_id, role) values (${ws}, ${bob.userId}, 'member')`,
    );

    // members: change a role, never leave the workspace without an owner, remove
    await as('patch', `/workspaces/${ws}/members/${bob.userId}`)
      .send({ role: 'boss' })
      .expect(400);
    await as('patch', `/workspaces/${ws}/members/${bob.userId}`)
      .send({ role: 'admin' })
      .expect(200);
    expect(
      code(
        await as('patch', `/workspaces/${ws}/members/${ann.userId}`)
          .send({ role: 'member' })
          .expect(409),
      ),
    ).toBe('LAST_OWNER');
    expect(
      code(
        await as('delete', `/workspaces/${ws}/members/${ann.userId}`).expect(
          409,
        ),
      ),
    ).toBe('LAST_OWNER');
    const left = (
      await as('delete', `/workspaces/${ws}/members/${bob.userId}`).expect(200)
    ).body.data as { members: { id: string }[] };
    expect(left.members.map((m) => m.id)).toEqual([ann.userId]);
    await as('delete', `/workspaces/${ws}/members/${bob.userId}`).expect(404);

    // orders: a pending order marked paid starts the plan; then refunded and back to Free
    const order = (
      await t.db
        .execute(sql`insert into billing_orders (workspace_id, created_by, order_code, plan, cycle, editors_billed, amount_vnd, status, provider)
      values (${ws}, ${ann.userId}, 4242, 'team', 'monthly', 1, 29000, 'pending', 'sepay') returning id`)
    ).rows[0].id as string;
    const paid = (
      await as('post', `/billing/orders/${order}/mark-paid`).expect(200)
    ).body.data as { status: string };
    expect(paid.status).toBe('paid');
    expect(
      (await as('get', `/workspaces/${ws}`).expect(200)).body.data.plan,
    ).toBe('team');
    expect(
      code(await as('post', `/billing/orders/${order}/cancel`).expect(409)),
    ).toBe('ORDER_STATE');
    await as('post', `/billing/orders/${order}/refund`)
      .send({ downgrade: true })
      .expect(200);
    expect(
      (await as('get', `/workspaces/${ws}`).expect(200)).body.data.plan,
    ).toBe('free');

    // old log lines go when the clean-up runs
    await t.db.execute(
      sql`insert into audit_log (workspace_id, actor_type, action, entity_type, metadata, created_at) values (${ws}, 'user', 'old.thing', 'thing', '{}', now() - interval '400 days')`,
    );
    const pruned = (await as('post', '/health/prune').expect(200)).body
      .data as { deletedLines: number; days: number };
    expect(pruned.days).toBe(365);
    expect(pruned.deletedLines).toBeGreaterThanOrEqual(1);
    expect(
      (await as('get', '/health').expect(200)).body.data.retention,
    ).toMatchObject({ days: 365 });

    // an admin session left unused for more than 30 minutes ends
    await t.db.execute(
      sql`update sessions set last_used_at = now() - interval '31 minutes' where user_id = ${boss.userId} and kind = 'admin'`,
    );
    await as('get', '/overview').expect(401);
  });

  it('deletes an account', async () => {
    const { as, ann } = await setup();
    await as('delete', `/users/${ann.userId}`).expect(204);
    await as('get', `/users/${ann.userId}`).expect(404);
  });
  it('records admin sign-ins and sign-outs, per admin, and shows the admin as online', async () => {
    const { boss, ann, as } = await setup();
    await makeAdmin(ann.userId);
    const annAdmin = (await signInAdmin('ann@veriqa.test')).cookie;

    const all = await as('get', '/actions').expect(200);
    const actions = (
      all.body.data as { action: string; adminEmail: string }[]
    ).map((a) => `${a.adminEmail} ${a.action}`);
    expect(actions).toEqual(
      expect.arrayContaining([
        'boss@veriqa.test admin.sign_in',
        'boss@veriqa.test admin.mfa_enabled',
        'ann@veriqa.test admin.sign_in',
      ]),
    );
    // one admin's own lines
    const mine = await as('get', `/actions?adminId=${ann.userId}`).expect(200);
    expect(
      (mine.body.data as { adminEmail: string }[]).every(
        (a) => a.adminEmail === 'ann@veriqa.test',
      ),
    ).toBe(true);
    await as('get', '/actions?adminId=nope').expect(400);

    // signed in to the admin site = a sign-in time; using it = online
    await t.db.execute(
      sql`update sessions set last_used_at = now() - interval '2 minutes' where kind = 'admin'`,
    );
    await as('get', '/overview').expect(200);
    const user = await as('get', `/users/${boss.userId}`).expect(200);
    expect(user.body.data.lastSignInAt).toBeTruthy();
    await new Promise((r) => setTimeout(r, 100));
    const seen = await t.db.execute<{ seen: string | null }>(
      sql`select last_seen_at as seen from users where id = ${boss.userId}`,
    );
    expect(seen.rows[0].seen).toBeTruthy();

    await t
      .http()
      .post('/admin/auth/logout')
      .set('Cookie', annAdmin)
      .expect(204);
    const after = await as('get', `/actions?adminId=${ann.userId}`).expect(200);
    expect((after.body.data as { action: string }[])[0].action).toBe(
      'admin.sign_out',
    );
  });
  it('counts the activity log up to 10,000 lines and filters it', async () => {
    const { as, ann } = await setup();
    await t.db.execute(sql`
      insert into audit_log (workspace_id, actor_type, actor_user_id, action, entity_type, entity_id, metadata, created_at)
      select ${ann.workspaceId}, 'user', ${ann.userId},
        case when g % 10 = 0 then 'auth.login.failed' else 'test-cases.update' end,
        case when g % 10 = 0 then null else 'test_case' end, g::text,
        jsonb_build_object('label', 'Case ' || g, 'ip', '10.0.0.' || (g % 7)),
        now() - (g || ' seconds')::interval
      from generate_series(1, 10050) g`);
    const all = await as('get', '/activity?days=0&page=3&pageSize=10').expect(
      200,
    );
    expect(all.body.meta).toMatchObject({
      total: 10000,
      more: true,
      page: 3,
      pageSize: 10,
    });
    expect(all.body.data).toHaveLength(10);

    const failed = await as('get', '/activity?failed=true').expect(200);
    expect(failed.body.meta).toMatchObject({ total: 1005, more: false });
    const mine = await as(
      'get',
      `/activity?workspaceId=${ann.workspaceId}&q=Case 1234&days=0`,
    ).expect(200);
    expect(
      (mine.body.data as { metadata: { label: string } }[]).map(
        (a) => a.metadata.label,
      ),
    ).toContain('Case 1234');
    const signIns = await as('get', '/activity?types=auth&days=0').expect(200);
    expect(
      (signIns.body.data as { action: string }[]).every((a) =>
        a.action.startsWith('auth.'),
      ),
    ).toBe(true);
    // deep pages still answer
    await as('get', '/activity?days=0&page=1005').expect(200);
  });
});
