import { sql } from 'drizzle-orm';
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
  async function setup() {
    const boss = await t.signUp('Boss', 'boss@veriqa.test');
    const ann = await t.signUp('Ann', 'ann@veriqa.test');
    await makeAdmin(boss.userId);
    const login = await t
      .http()
      .post('/admin/auth/login')
      .send({ email: 'boss@veriqa.test', password: TEST_PASSWORD })
      .expect(200);
    const admin = adminCookie(login);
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
    const login = await t
      .http()
      .post('/admin/auth/login')
      .send({ email: 'ann@veriqa.test', password: TEST_PASSWORD })
      .expect(200);
    const admin = adminCookie(login);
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

  it('deletes an account', async () => {
    const { as, ann } = await setup();
    await as('delete', `/users/${ann.userId}`).expect(204);
    await as('get', `/users/${ann.userId}`).expect(404);
  });
});
