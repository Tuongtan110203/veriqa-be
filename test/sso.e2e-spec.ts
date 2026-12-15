import { authConfig, type AuthConfig } from '../src/config/auth.config';
import {
  SsoClient,
  type SsoIdentity,
  type SsoProvider,
} from '../src/modules/auth/sso-client';
import { createTestApp } from './test-app';

function cookieHeader(
  res: { headers: Record<string, string | string[] | undefined> },
  name: string,
): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const found = list.find((c) => c.startsWith(`${name}=`));
  if (!found) {
    throw new Error(`Expected Set-Cookie "${name}" in ${JSON.stringify(list)}`);
  }
  return found.split(';')[0];
}

function hasCookie(
  res: { headers: Record<string, string | string[] | undefined> },
  name: string,
): boolean {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.some(
    (c) => c.startsWith(`${name}=`) && !c.startsWith(`${name}=;`),
  );
}

describe('Google & Microsoft SSO authentication (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let cfg: AuthConfig;
  let savedSso: AuthConfig['sso'];
  let nextIdentity: SsoIdentity;

  const fakeSso: SsoClient = {
    authorizeUrl(provider: SsoProvider, opts) {
      const q = new URLSearchParams({
        client_id: opts.clientId,
        redirect_uri: opts.redirectUri,
        state: opts.state,
        ...(opts.tenantId ? { tenant: opts.tenantId } : {}),
      });
      return `https://fake-sso.test/${provider}/authorize?${q}`;
    },
    exchangeCode() {
      return Promise.resolve(nextIdentity);
    },
  };

  beforeAll(async () => {
    ctx = await createTestApp((b) =>
      b.overrideProvider(SsoClient).useValue(fakeSso),
    );
    cfg = ctx.app.get<AuthConfig>(authConfig.KEY);
    savedSso = structuredClone(cfg.sso);
  });

  afterAll(async () => {
    cfg.sso = savedSso;
    await ctx.app.close();
  });

  beforeEach(async () => {
    await ctx.reset();
    cfg.sso = {
      google: { clientId: 'g-client', clientSecret: 'g-secret' },
      microsoft: {
        clientId: 'm-client',
        clientSecret: 'm-secret',
        tenantId: 'common',
      },
    };
    nextIdentity = {
      provider: 'google',
      providerAccountId: 'g-ada-1',
      email: 'ada@veriqa.test',
      emailVerified: true,
      name: 'Ada Lovelace',
      avatarUrl: null,
    };
  });

  it('reports configured status and handles unconfigured/unsupported providers', async () => {
    cfg.sso = {
      google: { clientId: '', clientSecret: '' },
      microsoft: { clientId: '', clientSecret: '', tenantId: 'common' },
    };

    const off = await ctx.http().get('/auth/providers').expect(200);
    expect(off.body.data).toEqual({ google: false, microsoft: false });

    const unconf = await ctx.http().get('/auth/google/start').expect(302);
    expect(unconf.headers.location).toContain(
      '/login?sso_error=not_configured&provider=google',
    );

    await ctx.http().get('/auth/github/start').expect(404);

    cfg.sso.google = { clientId: 'g-client', clientSecret: 'g-secret' };
    const partial = await ctx.http().get('/auth/providers').expect(200);
    expect(partial.body.data).toEqual({ google: true, microsoft: false });
  });

  it('creates a new Google user, persists linked account, and authenticates /me', async () => {
    const start = await ctx
      .http()
      .get('/auth/google/start?next=%2Fprojects')
      .expect(302);
    const ssoCookie = cookieHeader(start, cfg.ssoStateCookie);
    const authorize = new URL(start.headers.location);
    expect(authorize.origin + authorize.pathname).toBe(
      'https://fake-sso.test/google/authorize',
    );
    const state = authorize.searchParams.get('state')!;
    expect(state).toBeTruthy();

    // Extra provider query params (scope, authuser, prompt) must be tolerated.
    const cb = await ctx
      .http()
      .get('/auth/google/callback')
      .query({ code: 'auth-code-1', state, scope: 'openid email' })
      .set('Cookie', ssoCookie)
      .expect(302);

    expect(cb.headers.location).toBe(`${cfg.appUrl}/projects`);
    const session = cookieHeader(cb, cfg.sessionCookie);

    const me = await ctx.http().get('/me').set('Cookie', session).expect(200);
    expect(me.body.data.user).toMatchObject({
      email: 'ada@veriqa.test',
      name: 'Ada Lovelace',
    });
    expect(me.body.data.workspaces).toEqual([]);

    // Repeat login resolves the same linked user without changing id.
    const start2 = await ctx.http().get('/auth/google/start').expect(302);
    const state2 = new URL(start2.headers.location).searchParams.get('state')!;
    const cb2 = await ctx
      .http()
      .get('/auth/google/callback')
      .query({ code: 'auth-code-2', state: state2 })
      .set('Cookie', cookieHeader(start2, cfg.ssoStateCookie))
      .expect(302);

    const me2 = await ctx
      .http()
      .get('/me')
      .set('Cookie', cookieHeader(cb2, cfg.sessionCookie))
      .expect(200);
    expect(me2.body.data.user.id).toBe(me.body.data.user.id);
  });

  it('rejects missing/mismatched CSRF state and provider denial errors', async () => {
    const start = await ctx.http().get('/auth/google/start').expect(302);
    const state = new URL(start.headers.location).searchParams.get('state')!;

    // Missing cookie nonce
    const noCookie = await ctx
      .http()
      .get('/auth/google/callback')
      .query({ code: 'code', state })
      .expect(302);
    expect(noCookie.headers.location).toContain('sso_error=invalid_state');
    expect(hasCookie(noCookie, cfg.sessionCookie)).toBe(false);

    // Provider returned error=access_denied
    const denied = await ctx
      .http()
      .get('/auth/google/callback')
      .query({ error: 'access_denied', state })
      .set('Cookie', cookieHeader(start, cfg.ssoStateCookie))
      .expect(302);
    expect(denied.headers.location).toContain(
      'sso_error=access_denied&provider=google',
    );
    expect(hasCookie(denied, cfg.sessionCookie)).toBe(false);
  });

  it('auto-links verified email matches to existing accounts and blocks unverified emails', async () => {
    const existing = await ctx.signUp('Linus', 'linus@veriqa.test');

    // Unverified provider email must be rejected.
    nextIdentity = {
      provider: 'google',
      providerAccountId: 'g-linus-1',
      email: 'linus@veriqa.test',
      emailVerified: false,
      name: 'Linus',
      avatarUrl: null,
    };
    const startBad = await ctx.http().get('/auth/google/start').expect(302);
    const badCb = await ctx
      .http()
      .get('/auth/google/callback')
      .query({
        code: 'c1',
        state: new URL(startBad.headers.location).searchParams.get('state')!,
      })
      .set('Cookie', cookieHeader(startBad, cfg.ssoStateCookie))
      .expect(302);
    expect(badCb.headers.location).toContain('sso_error=email_unverified');
    expect(hasCookie(badCb, cfg.sessionCookie)).toBe(false);

    // Verified provider email auto-links to existing user & preserves workspace.
    nextIdentity.emailVerified = true;
    const startOk = await ctx.http().get('/auth/google/start').expect(302);
    const okCb = await ctx
      .http()
      .get('/auth/google/callback')
      .query({
        code: 'c2',
        state: new URL(startOk.headers.location).searchParams.get('state')!,
      })
      .set('Cookie', cookieHeader(startOk, cfg.ssoStateCookie))
      .expect(302);

    const me = await ctx
      .http()
      .get('/me')
      .set('Cookie', cookieHeader(okCb, cfg.sessionCookie))
      .expect(200);
    const meData = me.body.data as {
      user: { id: string };
      workspaces: { id: string }[];
    };
    expect(meData.user.id).toBe(existing.userId);
    expect(meData.workspaces.map((w) => w.id)).toContain(existing.workspaceId);
  });

  it('auto-joins an invited workspace when signing up via Microsoft', async () => {
    const owner = await ctx.signUp('Owner', 'owner@veriqa.test');
    const inviteRes = await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .send({ email: 'grace@veriqa.test', role: 'member' })
      .expect(201);

    const { inviteUrl } = inviteRes.body.data as { inviteUrl: string };
    const inviteToken = decodeURIComponent(/token=([^&]+)/.exec(inviteUrl)![1]);

    nextIdentity = {
      provider: 'microsoft',
      providerAccountId: 'ms-grace-1',
      email: 'grace@veriqa.test',
      emailVerified: true,
      name: 'Grace Hopper',
      avatarUrl: null,
    };

    const start = await ctx
      .http()
      .get('/auth/microsoft/start')
      .query({ invite: inviteToken })
      .expect(302);
    expect(start.headers.location).toContain(
      'https://fake-sso.test/microsoft/authorize',
    );
    const state = new URL(start.headers.location).searchParams.get('state')!;

    const cb = await ctx
      .http()
      .get('/auth/microsoft/callback')
      .query({ code: 'ms-code', state, session_state: 'abc' })
      .set('Cookie', cookieHeader(start, cfg.ssoStateCookie))
      .expect(302);

    expect(cb.headers.location).toBe(`${cfg.appUrl}/dashboard`);

    const me = await ctx
      .http()
      .get('/me')
      .set('Cookie', cookieHeader(cb, cfg.sessionCookie))
      .expect(200);
    expect(me.body.data.workspaces).toHaveLength(1);
    expect(me.body.data.workspaces[0]).toMatchObject({
      id: owner.workspaceId,
      role: 'member',
    });
  });
});
