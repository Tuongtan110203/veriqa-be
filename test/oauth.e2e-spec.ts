import { createHash, randomBytes } from 'node:crypto';
import {
  createTestApp,
  type ErrorBody,
  sessionCookie,
  TEST_PASSWORD,
} from './test-app';

const REDIRECT = 'http://127.0.0.1:5555/callback';
type Tokens = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope: string;
};

describe('OAuth for MCP clients (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let owner: { cookie: string; userId: string; workspaceId: string };
  let clientId: string;

  const register = (redirect_uris: unknown, client_name = 'Claude Code') =>
    ctx
      .http()
      .post('/oauth/register')
      .send({ client_name, redirect_uris, grant_types: ['x'] });

  const pkce = () => {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    return { verifier, challenge };
  };

  const approve = (
    challenge: string,
    extra: object = {},
    cookie = owner.cookie,
  ) =>
    ctx
      .http()
      .post('/oauth/consent')
      .set('Cookie', cookie)
      .send({
        clientId,
        redirectUri: REDIRECT,
        approve: true,
        workspaceId: owner.workspaceId,
        scope: 'mcp:write',
        codeChallenge: challenge,
        state: 'xyz',
        ...extra,
      });

  const codeFor = async (challenge: string) => {
    const res = await approve(challenge).expect(200);
    const url = new URL(
      (res.body as { data: { redirectTo: string } }).data.redirectTo,
    );
    expect(url.searchParams.get('state')).toBe('xyz');
    return url.searchParams.get('code')!;
  };

  // real clients post form-encoded bodies with extra fields
  const token = (form: Record<string, string>) =>
    ctx
      .http()
      .post('/oauth/token')
      .type('form')
      .send({ client_id: clientId, resource: 'x', ...form });

  const exchange = (code: string, code_verifier: string, extra: object = {}) =>
    token({
      grant_type: 'authorization_code',
      code,
      code_verifier,
      redirect_uri: REDIRECT,
      ...extra,
    });

  const signIn = async () => {
    const { verifier, challenge } = pkce();
    const res = await exchange(await codeFor(challenge), verifier).expect(200);
    return res.body as Tokens;
  };

  const tools = (access: string) =>
    ctx
      .http()
      .post('/mcp')
      .set('Authorization', `Bearer ${access}`)
      .set('Accept', 'application/json, text/event-stream')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });

  const oauthError = (res: { body: unknown }) =>
    (res.body as { error: string }).error;

  beforeAll(async () => {
    ctx = await createTestApp();
    await ctx.reset();
    owner = await ctx.signUp('Owner', 'owner@veriqa.test');
    await ctx
      .http()
      .patch(`/workspaces/${owner.workspaceId}/mcp`)
      .set('Cookie', owner.cookie)
      .send({ enabled: true, permission: 'write' })
      .expect(200);
    const res = await register([REDIRECT]).expect(201);
    clientId = (res.body as { client_id: string }).client_id;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('tells a client with no token where to sign in', async () => {
    const res = await ctx.http().post('/mcp').send({}).expect(401);
    const header = res.headers['www-authenticate'];
    expect(header).toContain('/.well-known/oauth-protected-resource');

    const resource = await ctx
      .http()
      .get('/.well-known/oauth-protected-resource')
      .expect(200);
    const issuer = (resource.body as { authorization_servers: string[] })
      .authorization_servers[0];
    const server = await ctx
      .http()
      .get('/.well-known/oauth-authorization-server')
      .expect(200);
    expect(server.body).toMatchObject({
      issuer,
      token_endpoint: `${issuer}/oauth/token`,
      code_challenge_methods_supported: ['S256'],
    });
  });

  it.each([
    [[]],
    [['http://evil.example/cb']],
    [['javascript:alert(1)']],
    [['data:text/html,x']],
    [['https://a.example/cb#frag']],
    [['not a url']],
    ['https://a.example/cb'],
  ])('refuses to register %j', async (uris) => {
    const res = await register(uris).expect(400);
    expect(oauthError(res)).toBe('invalid_redirect_uri');
  });

  it('accepts https and application schemes', async () => {
    await register(['https://app.example/cb', 'cursor://mcp/cb']).expect(201);
  });

  it('sends the browser to consent, never to an unregistered address', async () => {
    const ask = (query: Record<string, string>) =>
      ctx
        .http()
        .get('/oauth/authorize')
        .query({
          client_id: clientId,
          redirect_uri: REDIRECT,
          response_type: 'code',
          code_challenge: pkce().challenge,
          code_challenge_method: 'S256',
          state: 's1',
          scope: 'mcp:read mcp:run other',
          ...query,
        });
    const ok = await ask({}).expect(302);
    const to = new URL(ok.headers.location);
    expect(to.pathname).toBe('/oauth/authorize');
    expect(to.searchParams.get('scope')).toBe('mcp:run');

    // another port of the same loopback address is the same client
    await ask({ redirect_uri: 'http://127.0.0.1:6000/callback' }).expect(302);
    for (const redirect_uri of [
      'http://127.0.0.1:5555/other',
      'https://evil.example/cb',
    ])
      await ask({ redirect_uri }).expect(400);
    await ask({ client_id: 'nobody' }).expect(400);

    // PKCE is required: the application hears why
    const plain = await ask({ code_challenge_method: 'plain' }).expect(302);
    const back = new URL(plain.headers.location);
    expect(back.origin).toBe('http://127.0.0.1:5555');
    expect(back.searchParams.get('error')).toBe('invalid_request');
  });

  it('signs a client in and lets it use the MCP server', async () => {
    const info = await ctx
      .http()
      .get('/oauth/consent')
      .query({ clientId, redirectUri: REDIRECT })
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(info.body.data).toMatchObject({
      clientName: 'Claude Code',
      returnsTo: '127.0.0.1:5555',
      workspaces: [{ id: owner.workspaceId, mcpEnabled: true }],
    });

    const t = await signIn();
    expect(t).toMatchObject({ scope: 'mcp:write', expires_in: 3600 });
    const listed = await tools(t.access_token).expect(200);
    // a write-level token: the tests tool offers its write commands
    expect(JSON.stringify(listed.body)).toContain('bulk_create');
    // it is only an MCP token: CI endpoints refuse it
    await ctx
      .http()
      .post('/ingest/projects/01a00000-0000-7000-8000-000000000000/runs')
      .set('Authorization', `Bearer ${t.access_token}`)
      .send({ name: 'x', environment: 'staging' })
      .expect(403);
  });

  it('gives a code one try and checks who redeems it', async () => {
    const a = pkce();
    const code = await codeFor(a.challenge);
    await exchange(code, a.verifier).expect(200);
    expect(oauthError(await exchange(code, a.verifier).expect(400))).toBe(
      'invalid_grant',
    );

    const b = pkce();
    const stolen = await codeFor(b.challenge);
    await exchange(stolen, pkce().verifier).expect(400);
    // the wrong guess used it up
    await exchange(stolen, b.verifier).expect(400);

    const c = pkce();
    await exchange(await codeFor(c.challenge), c.verifier, {
      redirect_uri: 'http://127.0.0.1:1/callback',
    }).expect(400);

    const d = pkce();
    const late = await codeFor(d.challenge);
    await ctx.db.execute(
      `update oauth_codes set expires_at = now() - interval '1 second'`,
    );
    await exchange(late, d.verifier).expect(400);

    expect(
      oauthError(await token({ grant_type: 'password' }).expect(400)),
    ).toBe('unsupported_grant_type');
    expect(
      oauthError(await token({ grant_type: 'refresh_token' }).expect(400)),
    ).toBe('invalid_request');
  });

  it('rotates tokens on refresh and stops after revoking', async () => {
    const first = await signIn();
    const renew = (refresh_token: string) =>
      token({ grant_type: 'refresh_token', refresh_token });
    const second = (await renew(first.refresh_token).expect(200))
      .body as Tokens;
    expect(second.access_token).not.toBe(first.access_token);
    await tools(first.access_token).expect(401);
    await tools(second.access_token).expect(200);
    await renew(first.refresh_token).expect(400);

    // revoked in the API keys list: no more renewing
    const list = await ctx
      .http()
      .get(`/workspaces/${owner.workspaceId}/api-tokens?pageSize=100`)
      .set('Cookie', owner.cookie)
      .expect(200);
    const row = (
      list.body as { data: { id: string; name: string; prefix: string }[] }
    ).data.find((x) => x.prefix === second.access_token.slice(0, 12))!;
    expect(row.name).toBe('Claude Code (OAuth)');
    await ctx
      .http()
      .delete(`/workspaces/${owner.workspaceId}/api-tokens/${row.id}`)
      .set('Cookie', owner.cookie)
      .expect(204);
    await tools(second.access_token).expect(401);
    await renew(second.refresh_token).expect(400);
  });

  it('lets only admins of a workspace with MCP on approve', async () => {
    const { challenge } = pkce();
    const refused = await approve(challenge, { approve: false }).expect(200);
    expect(
      (refused.body as { data: { redirectTo: string } }).data.redirectTo,
    ).toContain('error=access_denied');

    await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .send({ email: 'mem@veriqa.test', role: 'member' })
      .expect(201);
    const joined = await ctx
      .http()
      .post('/auth/register')
      .send({
        name: 'Mem',
        email: 'mem@veriqa.test',
        password: TEST_PASSWORD,
        invitationToken: ctx.mailer.lastLinkToken('mem@veriqa.test'),
      })
      .expect(201);
    const res = await approve(challenge, {}, sessionCookie(joined)).expect(403);
    expect((res.body as ErrorBody).error.code).toBe('OAUTH_NOT_ALLOWED');
    await approve(challenge, { workspaceId: undefined }).expect(403);
    await approve(challenge, {}, '').expect(401);

    await ctx
      .http()
      .patch(`/workspaces/${owner.workspaceId}/mcp`)
      .set('Cookie', owner.cookie)
      .send({ enabled: false })
      .expect(200);
    await approve(challenge).expect(403);
  });
});
