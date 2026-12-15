import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { sql } from 'drizzle-orm';
import type { AddressInfo } from 'node:net';
import { createTestApp, type ErrorBody, TEST_PASSWORD } from './test-app';

type Ctx = Awaited<ReturnType<typeof createTestApp>>;
type ToolReply = {
  result: { isError?: boolean; content: { text: string }[] };
};

const ANALYSIS = {
  title: 'Step-up returns 500',
  classification: 'product_bug',
  confidence: 0.9,
  evidence: [{ label: 'HTTP 500', detail: 'from risk', source: 'trace' }],
  hypotheses: [{ title: 'Missing rule', detail: 'no seed', confidence: 0.8 }],
  investigationSteps: ['Check logs'],
  fixes: [{ title: 'Fallback', detail: 'Use default', target: 'risk.ts' }],
};

describe('MCP server (e2e)', () => {
  let ctx: Ctx;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.app.close();
  });
  beforeEach(async () => {
    await ctx.reset();
  });

  async function setup() {
    const owner = await ctx.signUp('Owner', 'owner@veriqa.test', 'Acme');
    const project = async (key: string) => {
      const res = await ctx
        .http()
        .post(`/workspaces/${owner.workspaceId}/projects`)
        .set('Cookie', owner.cookie)
        .send({ key, name: `${key} project` })
        .expect(201);
      return res.body.data.id as string;
    };
    const payId = await project('PAY');
    const webId = await project('WEB');
    await ctx
      .http()
      .post(`/projects/${payId}/test-cases`)
      .set('Cookie', owner.cookie)
      .send({
        title: 'Top up wallet',
        tags: ['smoke'],
        steps: [{ action: 'Open top-up', expected: 'Form shows' }],
      })
      .expect(201);
    return { owner, payId, webId };
  }

  const enable = (
    o: { cookie: string; workspaceId: string },
    body: object = {},
  ) =>
    ctx
      .http()
      .patch(`/workspaces/${o.workspaceId}/mcp`)
      .set('Cookie', o.cookie)
      .send({ enabled: true, permission: 'write', ...body })
      .expect(200);

  async function token(
    o: { cookie: string; workspaceId: string },
    scopes: string[],
    projectId?: string,
  ) {
    const res = await ctx
      .http()
      .post(`/workspaces/${o.workspaceId}/api-tokens`)
      .set('Cookie', o.cookie)
      .send({ name: 'Claude Code', scopes, projectId })
      .expect(201);
    return res.body.data.token as string;
  }

  const rpc = (bearer: string, method: string, params?: object) =>
    ctx
      .http()
      .post('/mcp')
      .set('Authorization', `Bearer ${bearer}`)
      .set('Accept', 'application/json, text/event-stream')
      .set('User-Agent', 'claude-code/2.0')
      .send({ jsonrpc: '2.0', id: 1, method, params });

  async function call(bearer: string, name: string, args: object = {}) {
    const res = await rpc(bearer, 'tools/call', {
      name,
      arguments: args,
    }).expect(200);
    const { result } = res.body as ToolReply;
    const text = result.content[0].text;
    return {
      isError: !!result.isError,
      text,
      data: result.isError ? null : JSON.parse(text),
    };
  }

  const toolNames = async (bearer: string) => {
    const res = await rpc(bearer, 'tools/list').expect(200);
    return (res.body.result.tools as { name: string }[]).map((t) => t.name);
  };

  it('answers the MCP handshake without the API envelope', async () => {
    const { owner } = await setup();
    await enable(owner);
    const t = await token(owner, ['mcp:read']);
    const res = await rpc(t, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    }).expect(200);
    expect(res.body.success).toBeUndefined();
    expect(res.body.result.serverInfo.name).toBe('veriqa');
    await ctx.http().get('/mcp').expect(405);
    await ctx.http().delete('/mcp').expect(405);
  });

  it('rejects bad tokens, missing scope and a disabled server', async () => {
    const { owner } = await setup();
    const reader = await token(owner, ['mcp:read']);
    const ci = await token(owner, ['results:write']);

    const code = async (bearer: string, status: number) =>
      ((await rpc(bearer, 'tools/list').expect(status)).body as ErrorBody).error
        .code;

    await ctx.http().post('/mcp').send({}).expect(401);
    expect(await code('', 401)).toBe('INVALID_API_TOKEN');
    expect(await code('vq_live_nope', 401)).toBe('INVALID_API_TOKEN');
    // off by default
    expect(await code(reader, 403)).toBe('MCP_DISABLED');
    await enable(owner);
    expect(await code(ci, 403)).toBe('INSUFFICIENT_TOKEN_SCOPE');
    await rpc(reader, 'tools/list').expect(200);

    // revoked
    const list = await ctx
      .http()
      .get(`/workspaces/${owner.workspaceId}/api-tokens`)
      .set('Cookie', owner.cookie)
      .expect(200);
    for (const row of list.body.data as { id: string }[])
      await ctx
        .http()
        .delete(`/workspaces/${owner.workspaceId}/api-tokens/${row.id}`)
        .set('Cookie', owner.cookie)
        .expect(204);
    expect(await code(reader, 401)).toBe('INVALID_API_TOKEN');
  });

  it('exposes the lowest of setting, scope and creator role', async () => {
    const { owner } = await setup();
    await enable(owner);
    const read = [
      'list_projects',
      'search_test_cases',
      'get_test_case',
      'list_executions',
      'get_execution',
      'analyze_failure',
      'list_requirements',
      'get_requirement',
      'list_bugs',
      'get_bug',
      'list_scripts',
      'list_heal_events',
      'get_heal_event',
      'list_suites',
      'get_script',
      'list_visual_checks',
      'get_visual_check',
      'list_pull_requests',
      'get_pull_request',
      'list_explorations',
      'get_exploration',
    ];
    expect((await toolNames(await token(owner, ['mcp:read']))).sort()).toEqual(
      [...read].sort(),
    );
    expect((await toolNames(await token(owner, ['mcp:run']))).sort()).toEqual(
      [...read, 'run_tests'].sort(),
    );
    const full = await token(owner, ['mcp:write']);
    expect((await toolNames(full)).sort()).toEqual(
      [
        ...read,
        'run_tests',
        'create_test_case',
        'update_test_case',
        'create_project',
        'create_bug',
        'update_bug_status',
      ].sort(),
    );

    await enable(owner, { permission: 'read' });
    expect((await toolNames(full)).sort()).toEqual([...read].sort());
    await enable(owner, { disabledTools: ['get_execution'] });
    expect(await toolNames(full)).not.toContain('get_execution');

    // A call to a hidden tool fails and is logged.
    const res = await rpc(full, 'tools/call', {
      name: 'get_execution',
      arguments: { project: 'PAY', run: '1' },
    }).expect(200);
    expect(JSON.stringify(res.body)).toMatch(/not found|disabled/i);
    const log = await ctx
      .http()
      .get(`/workspaces/${owner.workspaceId}/mcp/activity`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(log.body.data[0]).toMatchObject({
      action: 'mcp.get_execution',
      metadata: { ok: false, client: 'claude-code/2.0' },
    });

    // Demoted to viewer → read only; removed → token dead.
    await ctx.db.execute(
      sql`update workspace_members set role = 'viewer' where user_id = ${owner.userId}`,
    );
    await ctx.db.execute(
      sql`update mcp_server_settings set permission = 'write', disabled_tools = '{}'`,
    );
    expect(await toolNames(full)).toEqual(read);
    await ctx.db.execute(
      sql`delete from workspace_members where user_id = ${owner.userId}`,
    );
    await rpc(full, 'tools/list').expect(401);
  });

  it('reads projects, cases and runs, and keeps tenants apart', async () => {
    const { owner, payId } = await setup();
    await enable(owner);
    const t = await token(owner, ['mcp:read']);

    const projects = await call(t, 'list_projects');
    expect((projects.data as { key: string }[]).map((p) => p.key)).toEqual([
      'PAY',
      'WEB',
    ]);

    const found = await call(t, 'search_test_cases', {
      project: 'pay',
      query: 'wallet',
      tags: ['smoke'],
    });
    expect(found.data.total).toBe(1);
    const code = found.data.cases[0].code as string;

    const one = await call(t, 'get_test_case', { project: payId, code });
    expect(one.data.steps[0]).toMatchObject({ action: 'Open top-up' });
    expect(
      (await call(t, 'get_test_case', { project: 'PAY', code: 'PAY-999' }))
        .text,
    ).toMatch(/^TEST_CASE_NOT_FOUND|NOT_FOUND/);
    expect(
      (await call(t, 'get_test_case', { project: 'PAY', code: 'abc' })).text,
    ).toMatch(/^VALIDATION_FAILED/);
    expect(
      (await call(t, 'get_execution', { project: 'PAY', run: '99' })).isError,
    ).toBe(true);

    // limit boundaries
    for (const limit of [0, 51])
      expect(
        JSON.stringify(
          (
            await rpc(t, 'tools/call', {
              name: 'search_test_cases',
              arguments: { project: 'PAY', limit },
            }).expect(200)
          ).body,
        ),
      ).toMatch(/invalid/i);

    // A token limited to one project does not see the other.
    const scoped = await token(owner, ['mcp:read'], payId);
    expect((await call(scoped, 'list_projects')).data).toHaveLength(1);
    expect(
      (await call(scoped, 'search_test_cases', { project: 'WEB' })).text,
    ).toMatch(/^PROJECT_NOT_FOUND/);

    // Another workspace's project stays invisible, by id and by key.
    const other = await ctx.signUp('Eve', 'eve@veriqa.test', 'Evil');
    await enable(other);
    const evil = await token(other, ['mcp:write']);
    for (const project of [payId, 'PAY'])
      expect((await call(evil, 'search_test_cases', { project })).text).toMatch(
        /^PROJECT_NOT_FOUND/,
      );
    const activity = await ctx
      .http()
      .get(`/workspaces/${owner.workspaceId}/mcp/activity`)
      .set('Cookie', other.cookie)
      .expect(404);
    expect(activity.body.error.code).toBe('WORKSPACE_NOT_FOUND');
  });

  it('creates draft cases with the same validation as the API', async () => {
    const { owner, payId } = await setup();
    await enable(owner);
    const t = await token(owner, ['mcp:write']);

    const ok = await call(t, 'create_test_case', {
      project: 'PAY',
      title: '  Refund a payment  ',
      steps: [{ action: 'Refund', expected: 'Refunded' }],
    });
    expect(ok.data).toMatchObject({
      title: 'Refund a payment',
      status: 'draft',
    });

    const short = await call(t, 'create_test_case', {
      project: 'PAY',
      title: 'ab',
    });
    expect(short.text).toMatch(/^VALIDATION_FAILED.*title/);

    const list = await ctx
      .http()
      .get(`/projects/${payId}/test-cases`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(list.body.data).toHaveLength(2);
  });

  it('reports failures; only a run-level connection spends AI budget', async () => {
    const { owner, payId } = await setup();
    await enable(owner);
    const ciToken = await token(owner, ['results:write'], payId);
    const run = await ctx
      .http()
      .post(`/ingest/projects/${payId}/runs`)
      .set('Authorization', `Bearer ${ciToken}`)
      .send({ name: 'CI', environment: 'staging' })
      .expect(201);
    const runId = run.body.data.runId ?? run.body.data.id;
    await ctx
      .http()
      .post(`/ingest/projects/${payId}/runs/${runId}/results`)
      .set('Authorization', `Bearer ${ciToken}`)
      .send({
        results: [
          {
            title: 'Top up wallet',
            status: 'failed',
            errorMessage: 'Expected 200, got 500',
            stackTrace: 'at pay.spec.ts:10',
          },
        ],
      })
      .expect((r) => {
        if (r.status >= 300) throw new Error(JSON.stringify(r.body));
      });

    const reader = await token(owner, ['mcp:read']);
    const runs = await call(reader, 'list_executions', { project: 'PAY' });
    const exec = await call(reader, 'get_execution', {
      project: 'PAY',
      run: `RUN-${runs.data[0].run as number}`,
    });
    expect(exec.data.failures[0].error).toContain('got 500');

    ctx.llm.queue.push({
      json: ANALYSIS,
      model: 'gemini-3-flash-preview',
      inputTokens: 10,
      outputTokens: 10,
    });
    await ctx
      .http()
      .post(`/projects/${payId}/runs/${runId}/analyze-failures`)
      .set('Cookie', owner.cookie)
      .expect(200);
    const llmCalls = ctx.llm.calls.length;
    await ctx.db.execute(sql`update failure_clusters set ai_job_id = null`);

    const clusters = await call(reader, 'analyze_failure', { project: 'PAY' });
    expect(clusters.data.clusters).toHaveLength(1);
    const code = clusters.data.clusters[0].code as string;
    const readOnly = await call(reader, 'analyze_failure', {
      project: 'PAY',
      failure: code,
    });
    expect(readOnly.data.analyzed).toBe(false);
    expect(ctx.llm.calls.length).toBe(llmCalls);

    ctx.llm.queue.push({
      json: ANALYSIS,
      model: 'gemini-3-flash-preview',
      inputTokens: 10,
      outputTokens: 10,
    });
    const runner = await token(owner, ['mcp:run']);
    const analyzed = await call(runner, 'analyze_failure', {
      project: 'PAY',
      failure: code,
    });
    expect(analyzed.text).toContain('product_bug');
    expect(ctx.llm.calls.length).toBe(llmCalls + 1);

    // CI not connected → readable tool error
    expect((await call(runner, 'run_tests', { project: 'PAY' })).text).toMatch(
      /^CI_NOT_CONNECTED/,
    );
  });

  it('works with the official MCP client over real HTTP', async () => {
    const { owner } = await setup();
    await enable(owner);
    const bearer = await token(owner, ['mcp:read']);
    await ctx.app.listen(0);
    const server = ctx.app.getHttpServer() as { address(): AddressInfo };
    const client = new Client({ name: 'e2e', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${server.address().port}/mcp`),
        { requestInit: { headers: { Authorization: `Bearer ${bearer}` } } },
      ),
    );
    expect((await client.listTools()).tools).toHaveLength(21);
    const reply = await client.callTool({
      name: 'list_projects',
      arguments: {},
    });
    expect(JSON.stringify(reply.content)).toContain('PAY');
    await client.close();
  });

  it('settings: member reads, admin writes, input validated', async () => {
    const { owner } = await setup();
    const url = `/workspaces/${owner.workspaceId}/mcp`;
    const first = await ctx
      .http()
      .get(url)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(first.body.data).toMatchObject({
      enabled: false,
      permission: 'read',
      disabledTools: [],
    });
    expect(first.body.data.tools).toHaveLength(27);
    await ctx.http().get(url).expect(401);

    for (const body of [
      { permission: 'admin' },
      { disabledTools: ['drop_database'] },
      { enabled: null },
      { enabled: 'yes' },
      { extra: 1 },
    ])
      await ctx
        .http()
        .patch(url)
        .set('Cookie', owner.cookie)
        .send(body)
        .expect(400);

    // member: may read, may not change or see activity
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
    const cookie = ([] as string[])
      .concat(joined.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('veriqa_session='))!
      .split(';')[0];
    await ctx.http().get(url).set('Cookie', cookie).expect(200);
    await ctx
      .http()
      .patch(url)
      .set('Cookie', cookie)
      .send({ enabled: true })
      .expect(403);
    await ctx.http().get(`${url}/activity`).set('Cookie', cookie).expect(403);
  });

  it('supports extended read & write tools (projects, bugs, test case updates, requirements, scripts, healing)', async () => {
    const { owner, payId } = await setup();
    await enable(owner, { permission: 'write' });
    const full = await token(owner, ['mcp:write']);

    // create_project
    const createdProj = await call(full, 'create_project', {
      key: 'API',
      name: 'API Service',
    });
    expect(createdProj.isError).toBe(false);
    expect(createdProj.data).toMatchObject({ key: 'API', name: 'API Service' });

    // create_bug -> list_bugs -> get_bug -> update_bug_status
    const bug = await call(full, 'create_bug', {
      project: 'PAY',
      title: 'Checkout times out',
      severity: 'high',
    });
    expect(bug.isError).toBe(false);
    const bugCode = (bug.data as { code: string }).code;

    const bugsList = await call(full, 'list_bugs', { project: 'PAY' });
    expect((bugsList.data as { bugs: unknown[] }).bugs).toHaveLength(1);

    const gotBug = await call(full, 'get_bug', {
      project: 'PAY',
      bug: bugCode,
    });
    expect(gotBug.data).toMatchObject({
      code: bugCode,
      title: 'Checkout times out',
      status: 'open',
    });

    const updatedBug = await call(full, 'update_bug_status', {
      project: 'PAY',
      bug: bugCode,
      status: 'resolved',
      resolution: 'fixed',
    });
    expect(updatedBug.data).toMatchObject({
      code: bugCode,
      status: 'resolved',
      resolution: 'fixed',
    });

    // update_test_case
    const tc = await call(full, 'create_test_case', {
      project: 'PAY',
      title: 'Initial title',
    });
    const tcCode = (tc.data as { code: string }).code;
    const tcUpdated = await call(full, 'update_test_case', {
      project: 'PAY',
      code: tcCode,
      title: 'Updated title',
      priority: 'high',
    });
    expect(tcUpdated.data).toMatchObject({
      code: tcCode,
      title: 'Updated title',
      priority: 'high',
    });

    // list_requirements, list_scripts, list_heal_events
    const reqs = await call(full, 'list_requirements', { project: payId });
    expect(reqs.data).toEqual([]);
    const scripts = await call(full, 'list_scripts', { project: payId });
    expect(scripts.data).toEqual([]);
    const heals = await call(full, 'list_heal_events', { project: payId });
    expect(heals.data).toMatchObject({ events: [] });
    const suites = await call(full, 'list_suites', { project: payId });
    expect(suites.data).toEqual([]);
    const visuals = await call(full, 'list_visual_checks', { project: payId });
    expect(visuals.data).toMatchObject({ items: [] });
    const prs = await call(full, 'list_pull_requests', { project: payId });
    expect(prs.data).toMatchObject({ connected: false, items: [] });
    const explorations = await call(full, 'list_explorations', {
      project: payId,
    });
    expect(explorations.data).toEqual([]);
  });
});
