import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { sql } from 'drizzle-orm';
import type { AddressInfo } from 'node:net';
import { createTestApp, type ErrorBody, TEST_PASSWORD } from './test-app';

type Ctx = Awaited<ReturnType<typeof createTestApp>>;
type ToolReply = {
  result: { isError?: boolean; content: { text: string }[] };
};
type ListedTool = {
  name: string;
  inputSchema: { properties: Record<string, { enum?: string[] }> };
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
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

const ALL_TOOLS = [
  'analytics',
  'bugs',
  'environments',
  'explorations',
  'failures',
  'healing',
  'help',
  'notifications',
  'projects',
  'pull_requests',
  'repositories',
  'requirements',
  'results',
  'run_groups',
  'runs',
  'schedules',
  'scripts',
  'shared_steps',
  'suites',
  'tags',
  'test_plans',
  'test_report',
  'tests',
  'visual',
  'visual_site',
];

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
    const tc = await ctx
      .http()
      .post(`/projects/${payId}/test-cases`)
      .set('Cookie', owner.cookie)
      .send({
        title: 'Top up wallet',
        status: 'active',
        tags: ['smoke'],
        steps: [
          { action: 'Open top-up', expected: 'Form shows' },
          { action: 'Pay 10', expected: 'Balance +10' },
        ],
      })
      .expect(201);
    return { owner, payId, webId, topUp: tc.body.data.code as string };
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

  /** A call that must succeed; returns its data. */

  async function ok(
    bearer: string,
    name: string,
    args: object = {},
  ): Promise<any> {
    const res = await call(bearer, name, args);
    if (res.isError) throw new Error(`${name}: ${res.text}`);
    return res.data;
  }

  const listTools = async (bearer: string) =>
    (await rpc(bearer, 'tools/list').expect(200)).body.result
      .tools as ListedTool[];
  const toolNames = async (bearer: string) =>
    (await listTools(bearer)).map((t) => t.name).sort();
  const commands = async (bearer: string, tool: string) =>
    (await listTools(bearer)).find((t) => t.name === tool)?.inputSchema
      .properties.command?.enum ?? null;

  const activity = async (o: { cookie: string; workspaceId: string }) =>
    (
      await ctx
        .http()
        .get(`/workspaces/${o.workspaceId}/mcp/activity`)
        .set('Cookie', o.cookie)
        .expect(200)
    ).body.data as { action: string; metadata: { ok: boolean } }[];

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

    const unauth = await ctx.http().post('/mcp').send({}).expect(401);
    expect(unauth.headers['www-authenticate']).toContain('resource_metadata');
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

  it('one tool per kind of data; commands follow setting, scope and role', async () => {
    const { owner } = await setup();
    await enable(owner);
    const reader = await token(owner, ['mcp:read']);
    const runner = await token(owner, ['mcp:run']);
    const full = await token(owner, ['mcp:write']);

    // Every tool has read commands, so every level sees all tools …
    for (const t of [reader, runner, full])
      expect(await toolNames(t)).toEqual(ALL_TOOLS);
    // … with fewer commands.
    const readTests = ['list', 'get', 'history', 'results', 'deleted'];
    const readRuns = ['list', 'get', 'activity', 'ci_options'];
    expect(await commands(reader, 'tests')).toEqual(readTests);
    expect(await commands(reader, 'runs')).toEqual(readRuns);
    expect(await commands(runner, 'runs')).toEqual([...readRuns, 'trigger_ci']);
    expect(await commands(full, 'runs')).toEqual([
      ...readRuns,
      'create',
      'update',
      'complete',
      'reopen',
      'rerun',
      'delete',
      'share',
      'import_junit',
      'trigger_ci',
    ]);
    // `help` has one command and takes no `command` argument.
    expect(await commands(full, 'help')).toBeNull();

    const tools = await listTools(full);
    const ann = (n: string) => tools.find((t) => t.name === n)!.annotations;
    expect(ann('analytics')).toMatchObject({ readOnlyHint: true });
    expect(ann('tests')).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
    expect(
      (await listTools(reader)).find((t) => t.name === 'tests')!.annotations,
    ).toMatchObject({ readOnlyHint: true, destructiveHint: false });

    // The workspace setting caps every token.
    await enable(owner, { permission: 'read' });
    expect(await commands(full, 'tests')).toEqual(readTests);

    // Switch off one command, or a whole tool.
    await enable(owner, { disabledTools: ['runs.get', 'bugs'] });
    expect(await commands(full, 'runs')).not.toContain('get');
    expect(await toolNames(full)).not.toContain('bugs');

    // A call to a switched-off command fails and is logged under tool.command.
    const res = await rpc(full, 'tools/call', {
      name: 'runs',
      arguments: { command: 'get', project: 'PAY', run: '1' },
    }).expect(200);
    expect(JSON.stringify(res.body)).toMatch(/invalid|not found|disabled/i);
    expect((await activity(owner))[0]).toMatchObject({
      action: 'mcp.runs.get',
      metadata: { ok: false, client: 'claude-code/2.0' },
    });
    const hidden = await rpc(full, 'tools/call', {
      name: 'bugs',
      arguments: { command: 'list', project: 'PAY' },
    }).expect(200);
    expect(JSON.stringify(hidden.body)).toMatch(/not found|disabled/i);
    expect((await activity(owner))[0].action).toBe('mcp.bugs.list');

    // Demoted to viewer → read commands only; removed → token dead.
    await ctx.db.execute(
      sql`update workspace_members set role = 'viewer' where user_id = ${owner.userId}`,
    );
    await ctx.db.execute(
      sql`update mcp_server_settings set permission = 'write', disabled_tools = '{}'`,
    );
    expect(await commands(full, 'tests')).toEqual(readTests);
    await ctx.db.execute(
      sql`delete from workspace_members where user_id = ${owner.userId}`,
    );
    await rpc(full, 'tools/list').expect(401);
  });

  it('reads projects and tests, counts them, and keeps tenants apart', async () => {
    const { owner, payId, topUp } = await setup();
    await enable(owner);
    const t = await token(owner, ['mcp:read']);

    const projects = await ok(t, 'projects', { command: 'list' });
    expect((projects as { key: string }[]).map((p) => p.key)).toEqual([
      'PAY',
      'WEB',
    ]);
    const info = await ok(t, 'projects', { command: 'info', project: 'pay' });
    expect(info).toMatchObject({
      key: 'PAY',
      test_cases: { total: 1 },
      tags: [{ name: 'smoke', cases: 1 }],
      members: [{ email: 'owner@veriqa.test', role: 'owner' }],
      ci: null,
    });
    expect(info.environments).toContain('staging');

    const found = await ok(t, 'tests', {
      command: 'list',
      project: 'pay',
      query: 'wallet',
      tags: ['smoke'],
    });
    expect(found).toMatchObject({ total: 1, page: 1 });
    expect(found.items[0]).toMatchObject({ code: topUp, steps: 2 });

    const counted = await ok(t, 'tests', {
      command: 'list',
      project: 'PAY',
      count: true,
      group_by: 'status',
    });
    expect(counted).toEqual({
      total: 1,
      group_by: 'status',
      groups: { active: 1 },
    });
    expect(
      await ok(t, 'tests', { command: 'list', project: 'PAY', count: true }),
    ).toEqual({ total: 1 });

    const one = await ok(t, 'tests', {
      command: 'get',
      project: payId,
      test: topUp,
    });
    expect(one.steps[0]).toMatchObject({ action: 'Open top-up' });

    // Errors are readable tool results, never HTTP errors.
    expect(
      (await call(t, 'tests', { command: 'get', project: 'PAY' })).text,
    ).toMatch(/^VALIDATION_FAILED: `test` is required/);
    expect(
      (
        await call(t, 'tests', {
          command: 'get',
          project: 'PAY',
          test: 'PAY-999999',
        })
      ).text,
    ).toMatch(/NOT_FOUND/);
    expect(
      (await call(t, 'tests', { command: 'get', project: 'PAY', test: 'abc' }))
        .text,
    ).toMatch(/^VALIDATION_FAILED/);
    expect(
      (await call(t, 'runs', { command: 'get', project: 'PAY', run: '99' }))
        .isError,
    ).toBe(true);
    expect(
      (
        await call(t, 'tests', {
          command: 'list',
          project: 'PAY',
          owner: 'x@y.z',
        })
      ).text,
    ).toMatch(/^MEMBER_NOT_FOUND/);

    // per_page boundaries and an unknown command are refused by the schema.
    for (const args of [
      { command: 'list', project: 'PAY', per_page: 0 },
      { command: 'list', project: 'PAY', per_page: 101 },
      { command: 'drop', project: 'PAY' },
    ])
      expect(
        JSON.stringify(
          (
            await rpc(t, 'tools/call', {
              name: 'tests',
              arguments: args,
            }).expect(200)
          ).body,
        ),
      ).toMatch(/invalid/i);

    // A token limited to one project does not see the other.
    const scoped = await token(owner, ['mcp:read'], payId);
    expect(await ok(scoped, 'projects', { command: 'list' })).toHaveLength(1);
    expect(
      (await call(scoped, 'tests', { command: 'list', project: 'WEB' })).text,
    ).toMatch(/^PROJECT_NOT_FOUND/);

    // Another workspace's project stays invisible, by id and by key.
    const other = await ctx.signUp('Eve', 'eve@veriqa.test', 'Evil');
    await enable(other);
    const evil = await token(other, ['mcp:write']);
    for (const project of [payId, 'PAY'])
      expect(
        (await call(evil, 'tests', { command: 'list', project })).text,
      ).toMatch(/^PROJECT_NOT_FOUND/);
    expect(
      (
        await call(evil, 'tests', {
          command: 'delete',
          project: payId,
          test: topUp,
        })
      ).text,
    ).toMatch(/^PROJECT_NOT_FOUND/);
    // Not a member of the other workspace → its people can't be named either.
    expect(
      (
        await call(evil, 'tests', {
          command: 'list',
          project: 'EVIL',
          owner: 'owner@veriqa.test',
        })
      ).isError,
    ).toBe(true);
    await ctx
      .http()
      .get(`/workspaces/${owner.workspaceId}/mcp/activity`)
      .set('Cookie', other.cookie)
      .expect(404);

    const help = await ok(t, 'help', { topic: 'ids' });
    expect(Object.keys(help)).toEqual(['ids']);
  });

  it('manages suites, tags and test cases with the same validation as the API', async () => {
    const { owner, payId, topUp } = await setup();
    await enable(owner);
    const t = await token(owner, ['mcp:write']);

    const suite = await ok(t, 'suites', {
      command: 'create',
      project: 'PAY',
      name: 'Wallet',
    });
    await ok(t, 'suites', {
      command: 'create',
      project: 'PAY',
      name: 'Refunds',
      parent: 'wallet',
    });
    const tree = await ok(t, 'suites', { command: 'list', project: 'PAY' });
    expect(tree).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Refunds', parent: 'Wallet' }),
      ]),
    );

    const created = await ok(t, 'tests', {
      command: 'create',
      project: 'PAY',
      title: '  Refund a payment  ',
      suite: 'Refunds',
      priority: 'high',
      owner: 'me',
      steps: [{ action: 'Refund', expected: 'Refunded' }],
    });
    expect(created).toMatchObject({
      title: 'Refund a payment',
      status: 'draft',
    });
    expect(
      (
        await call(t, 'tests', {
          command: 'create',
          project: 'PAY',
          title: 'ab',
        })
      ).text,
    ).toMatch(/^VALIDATION_FAILED.*title/);
    expect(
      (await call(t, 'tests', { command: 'create', project: 'PAY' })).text,
    ).toMatch(/`title` is required/);
    expect(
      (
        await call(t, 'tests', {
          command: 'create',
          project: 'PAY',
          title: 'Unknown suite',
          suite: 'Nope',
        })
      ).text,
    ).toMatch(/^SUITE_NOT_FOUND/);

    const updated = await ok(t, 'tests', {
      command: 'update',
      project: 'PAY',
      test: created.code,
      title: 'Refund a card payment',
      tags: ['refund', 'card'],
    });
    expect(updated).toMatchObject({
      title: 'Refund a card payment',
      tags: ['card', 'refund'],
    });
    expect(
      (
        await call(t, 'tests', {
          command: 'update',
          project: 'PAY',
          test: created.code,
        })
      ).text,
    ).toMatch(/Nothing to change/);

    const bulk = await ok(t, 'tests', {
      command: 'bulk_create',
      project: 'PAY',
      cases: [
        { title: 'Refund twice', suite: 'Refunds', tags: ['refund'] },
        { title: 'Refund after 30 days', priority: 'low' },
      ],
    });
    expect(bulk.created).toBe(2);
    // all or nothing
    expect(
      (
        await call(t, 'tests', {
          command: 'bulk_create',
          project: 'PAY',
          cases: [{ title: 'Fine title' }, { title: 'x' }],
        })
      ).isError,
    ).toBe(true);

    await ok(t, 'tests', {
      command: 'bulk_update',
      project: 'PAY',
      tests: [topUp, bulk.cases[1].code],
      status: 'active',
      add_tags: ['regression'],
    });
    const byTag = await ok(t, 'tests', {
      command: 'list',
      project: 'PAY',
      count: true,
      group_by: 'tag',
    });
    expect(byTag.groups).toMatchObject({ refund: 2, regression: 2, smoke: 1 });
    const bySuite = await ok(t, 'tests', {
      command: 'list',
      project: 'PAY',
      suite: 'Refunds',
    });
    expect(bySuite.total).toBe(2);

    const inSuite = await ok(t, 'suites', {
      command: 'get',
      project: 'PAY',
      suite: 'refunds',
    });
    expect(inSuite.total_cases).toBe(2);

    // delete → hidden → restore → history has versions
    await ok(t, 'tests', {
      command: 'delete',
      project: 'PAY',
      test: created.code,
    });
    expect(
      (
        await call(t, 'tests', {
          command: 'get',
          project: 'PAY',
          test: created.code,
        })
      ).text,
    ).toMatch(/NOT_FOUND/);
    await ok(t, 'tests', {
      command: 'restore',
      project: 'PAY',
      test: created.code,
    });
    const history = await ok(t, 'tests', {
      command: 'history',
      project: 'PAY',
      test: created.code,
    });
    expect(history.length).toBeGreaterThanOrEqual(3);

    // tags
    await ok(t, 'tags', {
      command: 'update',
      project: 'PAY',
      tag: '#card',
      color: '#4f46e5',
    });
    await ok(t, 'tags', { command: 'delete', project: 'PAY', tag: 'card' });
    const tags = await ok(t, 'tags', { command: 'list', project: 'PAY' });
    expect((tags as { name: string }[]).map((x) => x.name)).not.toContain(
      'card',
    );

    // suites: rename, delete (the two cases in its sub-suite move to the bin)
    await ok(t, 'suites', {
      command: 'update',
      project: 'PAY',
      suite: suite.id,
      name: 'E-wallet',
    });
    await ok(t, 'suites', {
      command: 'delete',
      project: 'PAY',
      suite: 'E-wallet',
    });
    const list = await ctx
      .http()
      .get(`/projects/${payId}/test-cases`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(
      (list.body.data as { title: string }[]).map((x) => x.title).sort(),
    ).toEqual(['Refund after 30 days', 'Top up wallet']);
    await ok(t, 'tests', {
      command: 'restore',
      project: 'PAY',
      test: created.code,
    });
    expect(
      await ok(t, 'tests', {
        command: 'get',
        project: 'PAY',
        test: created.code,
      }),
    ).toMatchObject({ title: 'Refund a card payment' });

    // Workspace admin only, never through a project-scoped token.
    expect(
      await ok(t, 'projects', { command: 'create', key: 'API', name: 'API' }),
    ).toMatchObject({ key: 'API' });
    const scoped = await token(owner, ['mcp:write'], payId);
    expect(
      (
        await call(scoped, 'projects', {
          command: 'create',
          key: 'APX',
          name: 'API x',
        })
      ).text,
    ).toMatch(/^INSUFFICIENT_ROLE/);
  });

  it('runs a manual test run step by step', async () => {
    const { owner, topUp } = await setup();
    await enable(owner);
    const t = await token(owner, ['mcp:write']);
    const second = await ok(t, 'tests', {
      command: 'create',
      project: 'PAY',
      title: 'Withdraw to bank',
      status: 'active',
      steps: [{ action: 'Withdraw', expected: 'Sent' }],
    });

    expect(
      (
        await call(t, 'runs', {
          command: 'create',
          project: 'PAY',
          name: 'Smoke',
        })
      ).text,
    ).toMatch(/`environment` is required/);
    const run = await ok(t, 'runs', {
      command: 'create',
      project: 'PAY',
      name: 'Smoke run',
      environment: 'staging',
      tests: [topUp, second.code],
      assignee: 'owner@veriqa.test',
    });
    expect(run).toMatchObject({ kind: 'manual', total: 2, untested: 2 });

    const tests = await ok(t, 'results', {
      command: 'list',
      project: 'PAY',
      run: `RUN-${run.run}`,
      assignee: 'me',
    });
    expect(tests.total).toBe(2);

    // step 2 fails → the test fails
    await ok(t, 'results', {
      command: 'update_step',
      project: 'PAY',
      run: String(run.run),
      test: topUp,
      step: 1,
      status: 'passed',
    });
    const step = await ok(t, 'results', {
      command: 'update_step',
      project: 'PAY',
      run: String(run.run),
      test: topUp,
      step: 2,
      status: 'failed',
      actual: 'Balance unchanged',
    });
    expect(step).toMatchObject({ status: 'failed', step: { step: 2 } });
    expect(
      (
        await call(t, 'results', {
          command: 'update_step',
          project: 'PAY',
          run: String(run.run),
          test: topUp,
          step: 9,
          status: 'passed',
        })
      ).text,
    ).toMatch(/^STEP_NOT_FOUND/);

    await ok(t, 'results', {
      command: 'update',
      project: 'PAY',
      run: String(run.run),
      test: topUp,
      actual_result: 'Balance stays 0',
    });
    await ok(t, 'results', {
      command: 'comment',
      project: 'PAY',
      run: String(run.run),
      test: topUp,
      body: 'Seen on Android too',
    });
    const detail = await ok(t, 'results', {
      command: 'get',
      project: 'PAY',
      run: String(run.run),
      test: topUp,
    });
    expect(detail).toMatchObject({
      status: 'failed',
      actual_result: 'Balance stays 0',
      comments: [{ body: 'Seen on Android too' }],
    });
    expect(detail.steps[1]).toMatchObject({ step: 2, status: 'failed' });

    await ok(t, 'results', {
      command: 'bulk_update',
      project: 'PAY',
      run: String(run.run),
      tests: [second.code],
      status: 'passed',
    });
    // flaky can be filtered on, never set
    expect(
      (
        await call(t, 'results', {
          command: 'update',
          project: 'PAY',
          run: String(run.run),
          test: second.code,
          status: 'flaky',
        })
      ).text,
    ).toMatch(/^VALIDATION_FAILED.*status/);

    const done = await ok(t, 'runs', {
      command: 'complete',
      project: 'PAY',
      run: String(run.run),
    });
    expect(done).toMatchObject({ status: 'failed', passed: 1, failed: 1 });
    expect(
      (
        await call(t, 'results', {
          command: 'update',
          project: 'PAY',
          run: String(run.run),
          test: topUp,
          status: 'passed',
        })
      ).isError,
    ).toBe(true);

    const again = await ok(t, 'runs', {
      command: 'rerun',
      project: 'PAY',
      run: String(run.run),
    });
    expect(again).toMatchObject({ total: 1, status: 'running' });

    const byStatus = await ok(t, 'runs', {
      command: 'list',
      project: 'PAY',
      count: true,
      group_by: 'status',
    });
    expect(byStatus).toMatchObject({
      total: 2,
      groups: { failed: 1, running: 1 },
    });
    await ok(t, 'runs', { command: 'delete', project: 'PAY', run: again.id });
    expect(
      (await ok(t, 'runs', { command: 'list', project: 'PAY' })).total,
    ).toBe(1);
  });

  it('reports failures; only a run-level connection spends AI budget', async () => {
    const { owner, payId, topUp } = await setup();
    await enable(owner);
    const ciToken = await token(owner, ['results:write'], payId);
    const run = await ctx
      .http()
      .post(`/ingest/projects/${payId}/runs`)
      .set('Authorization', `Bearer ${ciToken}`)
      .send({ name: 'CI', environment: 'staging' })
      .expect(201);
    const runId = (run.body.data.runId ?? run.body.data.id) as string;
    await ctx
      .http()
      .post(`/ingest/projects/${payId}/runs/${runId}/results`)
      .set('Authorization', `Bearer ${ciToken}`)
      .send({
        results: [
          {
            title: `Top up wallet @${topUp}`,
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
    const runs = await ok(reader, 'runs', {
      command: 'list',
      project: 'PAY',
      kind: 'automated',
    });
    const exec = await ok(reader, 'runs', {
      command: 'get',
      project: 'PAY',
      run: `RUN-${runs.items[0].run as number}`,
    });
    expect(exec.failures[0].error).toContain('got 500');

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

    const clusters = await ok(reader, 'failures', {
      command: 'list',
      project: 'PAY',
    });
    expect(clusters.items).toHaveLength(1);
    const code = clusters.items[0].failure as string;
    const readOnly = await ok(reader, 'failures', {
      command: 'get',
      project: 'PAY',
      failure: code,
    });
    expect(readOnly.analyzed).toBe(false);
    expect(ctx.llm.calls.length).toBe(llmCalls);
    // a read-only connection cannot even ask
    expect(await commands(reader, 'failures')).toEqual([
      'list',
      'get',
      'flaky',
      'settings',
    ]);

    ctx.llm.queue.push({
      json: ANALYSIS,
      model: 'gemini-3-flash-preview',
      inputTokens: 10,
      outputTokens: 10,
    });
    const runner = await token(owner, ['mcp:run']);
    const analyzed = await call(runner, 'failures', {
      command: 'analyze',
      project: 'PAY',
      failure: code,
    });
    expect(analyzed.text).toContain('product_bug');
    expect(ctx.llm.calls.length).toBe(llmCalls + 1);

    const writer = await token(owner, ['mcp:write']);
    const triaged = await ok(writer, 'failures', {
      command: 'update',
      project: 'PAY',
      failure: code,
      status: 'investigating',
      assignee: 'me',
    });
    expect(triaged.status).toBe('investigating');
    await ok(writer, 'failures', {
      command: 'quarantine',
      project: 'PAY',
      test: topUp,
      quarantined: true,
    });
    const flaky = await ok(reader, 'failures', {
      command: 'flaky',
      project: 'PAY',
      quarantined_only: true,
    });
    expect(JSON.stringify(flaky)).toContain(topUp);

    // CI not connected → readable tool error
    expect(
      (await call(runner, 'runs', { command: 'trigger_ci', project: 'PAY' }))
        .text,
    ).toMatch(/^CI_NOT_CONNECTED/);
  });

  it('tracks requirements and bugs', async () => {
    const { owner, payId, topUp } = await setup();
    await enable(owner);
    const t = await token(owner, ['mcp:write']);

    const req = await ok(t, 'requirements', {
      command: 'create',
      project: 'PAY',
      title: 'Wallet top-up',
      text: '# Top-up\n\nA user can top up the wallet with a card. The balance grows at once.',
    });
    expect(req).toMatchObject({ title: 'Wallet top-up', linked_tests: [] });
    // analysis needs the run-level command; a write token has it, a read one has no create at all
    const linked = await ok(t, 'requirements', {
      command: 'link',
      project: 'PAY',
      requirement: req.requirement,
      test: topUp,
    });
    expect(linked.linked_tests).toHaveLength(1);
    await ok(t, 'requirements', {
      command: 'update',
      project: 'PAY',
      requirement: req.id,
      module: 'Wallet',
    });
    const list = await ok(t, 'requirements', {
      command: 'list',
      project: 'PAY',
    });
    expect(list[0]).toMatchObject({ module: 'Wallet' });
    const unlinked = await ok(t, 'requirements', {
      command: 'unlink',
      project: 'PAY',
      requirement: req.requirement,
      test: topUp,
    });
    expect(unlinked.linked_tests).toHaveLength(0);

    const bug = await ok(t, 'bugs', {
      command: 'create',
      project: 'PAY',
      title: 'Top-up times out',
      severity: 'high',
      test: topUp,
      assignee: 'me',
      steps_to_reproduce: '1. Top up 10',
    });
    expect(bug).toMatchObject({
      status: 'open',
      test: topUp,
      assignee: 'Owner',
    });
    await ok(t, 'bugs', {
      command: 'create',
      project: 'PAY',
      title: 'Typo on receipt',
      severity: 'low',
    });
    const bySeverity = await ok(t, 'bugs', {
      command: 'list',
      project: 'PAY',
      count: true,
      group_by: 'severity',
    });
    expect(bySeverity.groups).toEqual({ high: 1, low: 1 });
    // "me" = developer or QA (the reporter verifies by default); an email = the developer only
    const mine = await ok(t, 'bugs', {
      command: 'list',
      project: 'PAY',
      assignee: 'me',
    });
    expect(mine.total).toBe(2);
    const fixing = await ok(t, 'bugs', {
      command: 'list',
      project: 'PAY',
      assignee: 'owner@veriqa.test',
    });
    expect(fixing.total).toBe(1);

    expect(
      (
        await call(t, 'bugs', {
          command: 'update',
          project: 'PAY',
          bug: bug.bug,
          resolution: 'fixed',
        })
      ).isError,
    ).toBe(true);
    const fixed = await ok(t, 'bugs', {
      command: 'update',
      project: 'PAY',
      bug: bug.bug,
      status: 'resolved',
      resolution: 'fixed',
      fixed_in_version: '1.2.0',
    });
    expect(fixed).toMatchObject({
      status: 'resolved',
      resolution: 'fixed',
      fixed_in_version: '1.2.0',
    });
    const commented = await ok(t, 'bugs', {
      command: 'comment',
      project: 'PAY',
      bug: bug.bug,
      body: 'Verified on staging',
    });
    expect(commented.comments[0]).toMatchObject({
      body: 'Verified on staging',
    });
    await ok(t, 'bugs', { command: 'delete', project: 'PAY', bug: bug.id });
    expect(
      (await call(t, 'bugs', { command: 'get', project: 'PAY', bug: bug.bug }))
        .text,
    ).toMatch(/NOT_FOUND/);

    // The read-only tools answer on an empty project.
    expect(await ok(t, 'scripts', { command: 'list', project: payId })).toEqual(
      [],
    );
    expect(
      await ok(t, 'healing', { command: 'list', project: payId }),
    ).toMatchObject({ events: [] });
    expect(
      await ok(t, 'visual', { command: 'list', project: payId }),
    ).toMatchObject({ total: 0, items: [] });
    expect(
      await ok(t, 'pull_requests', { command: 'list', project: payId }),
    ).toMatchObject({ connected: false, items: [] });
    expect(
      await ok(t, 'explorations', { command: 'list', project: payId }),
    ).toEqual([]);
    expect(
      (
        await call(t, 'visual', {
          command: 'get',
          project: payId,
          snapshot: 'x',
        })
      ).text,
    ).toMatch(/^NOT_FOUND/);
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
    expect((await client.listTools()).tools).toHaveLength(ALL_TOOLS.length);
    const reply = await client.callTool({
      name: 'projects',
      arguments: { command: 'list' },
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
    expect(first.body.data.tools).toHaveLength(ALL_TOOLS.length);
    expect(
      (first.body.data.tools as { name: string; commands: unknown[] }[]).find(
        (x) => x.name === 'tests',
      )!.commands,
    ).toEqual(
      expect.arrayContaining([
        { name: 'delete', access: 'write', description: expect.any(String) },
      ]),
    );
    await ctx.http().get(url).expect(401);

    for (const body of [
      { permission: 'admin' },
      { disabledTools: ['drop_database'] },
      { disabledTools: ['get_execution'] },
      { disabledTools: ['help.read'] },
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
    await ctx
      .http()
      .patch(url)
      .set('Cookie', owner.cookie)
      .send({ disabledTools: ['tests.delete', 'visual'] })
      .expect(200);

    // Names from the old catalogue left in the database are ignored.
    await ctx.db.execute(
      sql`update mcp_server_settings set disabled_tools = '{get_execution,tests.delete}'`,
    );
    const again = await ctx
      .http()
      .get(url)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(again.body.data.disabledTools).toEqual(['tests.delete']);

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
});
