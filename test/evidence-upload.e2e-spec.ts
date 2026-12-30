import { sql } from 'drizzle-orm';
import { EvidenceUploadsService } from '../src/modules/executions/services/evidence-uploads.service';
import { createTestApp, type ErrorBody } from './test-app';

type Ctx = Awaited<ReturnType<typeof createTestApp>>;
type Reply = { result: { isError?: boolean; content: { text: string }[] } };
type Links = {
  test: string;
  result_id: string;
  step: number | null;
  uploads: { name: string; upload_url: string }[];
  expires_at: string;
};

const PNG = Buffer.from('\x89PNG\r\n\x1a\nfake', 'latin1');
const MB = 1024 * 1024;

describe('MCP results attachments_upload (e2e)', () => {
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
  afterEach(() => {
    jest.restoreAllMocks();
  });

  async function setup() {
    const owner = await ctx.signUp('Owner', 'owner@veriqa.test', 'Acme');
    const as = (method: 'get' | 'post' | 'patch', path: string) =>
      ctx.http()[method](path).set('Cookie', owner.cookie);
    const project = await as(
      'post',
      `/workspaces/${owner.workspaceId}/projects`,
    )
      .send({ key: 'PAY', name: 'Payments' })
      .expect(201);
    const projectId = project.body.data.id as string;
    const tc = await as('post', `/projects/${projectId}/test-cases`)
      .send({
        title: 'Top up wallet',
        status: 'active',
        steps: [
          { action: 'Open top-up', expected: 'Form shows' },
          { action: 'Pay 10', expected: 'Balance +10' },
        ],
      })
      .expect(201);
    const code = tc.body.data.code as string;
    await as('patch', `/workspaces/${owner.workspaceId}/mcp`)
      .send({ enabled: true, permission: 'write' })
      .expect(200);
    const token = async (scope: string) =>
      (
        await as('post', `/workspaces/${owner.workspaceId}/api-tokens`)
          .send({ name: scope, scopes: [scope] })
          .expect(201)
      ).body.data.token as string;
    const bearer = await token('mcp:write');

    const call = async (name: string, args: object, key = bearer) => {
      const res = await ctx
        .http()
        .post('/mcp')
        .set('Authorization', `Bearer ${key}`)
        .set('Accept', 'application/json, text/event-stream')
        .send({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: { project: 'PAY', ...args } },
        })
        .expect(200);
      const { result } = res.body as Reply;
      return { isError: !!result.isError, text: result.content[0].text };
    };
    const ok = async <T>(name: string, args: object) => {
      const r = await call(name, args);
      if (r.isError) throw new Error(r.text);
      return JSON.parse(r.text) as T;
    };
    const run = await ok<{ run: number; id: string }>('runs', {
      command: 'create',
      name: 'Smoke run',
      environment: 'staging',
      tests: [code],
    });
    const base = { run: String(run.run), test: code };
    const links = (args: object) =>
      ok<Links>('results', {
        command: 'attachments_upload',
        ...base,
        ...args,
      });
    const refused = async (args: object) =>
      (
        await call('results', {
          command: 'attachments_upload',
          ...base,
          ...args,
        })
      ).text;
    const detail = async (resultId: string) =>
      (
        await as(
          'get',
          `/projects/${projectId}/runs/${run.id}/results/${resultId}`,
        ).expect(200)
      ).body.data as {
        steps: { id: string }[];
        attachments: {
          id: string;
          name: string;
          kind: string;
          stepId: string | null;
          size: number;
          uploadedBy: { id: string } | null;
        }[];
      };
    return {
      owner,
      as,
      projectId,
      run,
      code,
      token,
      call,
      ok,
      links,
      refused,
      detail,
      base,
    };
  }

  const pathOf = (url: string) => new URL(url).pathname;
  /** No cookie and no token: the link is all a client has. */
  const send = (url: string, data = PNG, name = 'local.png') =>
    ctx.http().post(pathOf(url)).attach('file', data, name);
  const code = (res: { body: unknown }) => (res.body as ErrorBody).error.code;

  it('gives one link per file; the files land on the test and its step', async () => {
    const s = await setup();
    const got = await s.links({
      files: ['C:\\shots\\màn hình.png', 'videos/flow.webm'],
    });
    expect(got).toMatchObject({ test: s.code, step: null });
    expect(got.uploads.map((u) => u.name)).toEqual([
      'màn hình.png',
      'flow.webm',
    ]);
    expect(new Set(got.uploads.map((u) => u.upload_url)).size).toBe(2);
    const left = Date.parse(got.expires_at) - Date.now();
    expect(left).toBeGreaterThan(9 * 60_000);
    expect(left).toBeLessThanOrEqual(10 * 60_000);
    // asking for links attaches nothing
    expect((await s.detail(got.result_id)).attachments).toEqual([]);

    const first = await send(got.uploads[0].upload_url).expect(201);
    expect(first.body).toMatchObject({
      success: true,
      data: { name: 'màn hình.png' },
    });
    expect(JSON.stringify(first.body)).not.toMatch(/storageKey|storage_key/);
    await send(got.uploads[1].upload_url, Buffer.alloc(4 * MB, 1)).expect(201);
    const onStep = await s.links({ files: ['step.png'], step: 2 });
    await send(onStep.uploads[0].upload_url).expect(201);

    const d = await s.detail(got.result_id);
    const by = Object.fromEntries(d.attachments.map((a) => [a.name, a]));
    expect(by['màn hình.png']).toMatchObject({
      kind: 'screenshot',
      stepId: null,
      uploadedBy: { id: s.owner.userId },
    });
    expect(by['flow.webm']).toMatchObject({ kind: 'video', size: 4 * MB });
    expect(by['step.png'].stepId).toBe(d.steps[1].id);

    const file = await s
      .as(
        'get',
        `/projects/${s.projectId}/runs/${s.run.id}/results/${got.result_id}/attachments/${by['màn hình.png'].id}`,
      )
      .expect(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(file.body as Buffer, PNG)).toBe(0);

    // the run's own log has it; the address of the link is in no log
    const log = await s
      .as('get', `/projects/${s.projectId}/runs/${s.run.id}/activity`)
      .expect(200);
    expect(JSON.stringify(log.body)).toContain('Attached \\"flow.webm\\"');
    const leaked = await ctx.db.execute(
      sql`select 1 from audit_log where metadata::text like '%/uploads/evidence/%'`,
    );
    expect(leaked.rows).toHaveLength(0);
  });

  it('a link works once, also when used twice at the same moment, and expires', async () => {
    const s = await setup();
    const got = await s.links({ files: ['a.png', 'b.png', 'c.png'] });
    const [a, b, c] = got.uploads.map((u) => u.upload_url);

    await send(a).expect(201);
    expect(code(await send(a).expect(404))).toBe('UPLOAD_LINK_INVALID');

    const both = await Promise.all([send(b), send(b)]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 404]);

    const now = Date.now();
    const clock = jest.spyOn(Date, 'now');
    clock.mockReturnValue(now + 10 * 60_000 + 1000);
    expect(code(await send(c).expect(404))).toBe('UPLOAD_LINK_INVALID');
    clock.mockRestore();

    const made_up = await send('http://x/uploads/evidence/made-up').expect(404);
    expect(code(made_up)).toBe('UPLOAD_LINK_INVALID');
    expect((await s.detail(got.result_id)).attachments).toHaveLength(2);
  });

  it('after a failed upload the same link can be used again', async () => {
    const s = await setup();
    const got = await s.links({ files: ['a.png'] });
    const url = got.uploads[0].upload_url;
    expect(code(await ctx.http().post(pathOf(url)).expect(400))).toBe(
      'FILE_REQUIRED',
    );
    expect(code(await send(url, Buffer.alloc(25 * MB + 1)).expect(413))).toBe(
      'PAYLOAD_TOO_LARGE',
    );
    await send(url, Buffer.alloc(25 * MB)).expect(201);
  });

  it('refuses files, steps and tests that could not be attached', async () => {
    const s = await setup();
    expect(await s.refused({})).toMatch(/`files` is required/);
    expect(await s.refused({ files: ['a.html'] })).toMatch(/^UNSUPPORTED_FILE/);
    expect(await s.refused({ files: ['noextension'] })).toMatch(
      /^UNSUPPORTED_FILE/,
    );
    expect(await s.refused({ files: ['a.png'], step: 3 })).toMatch(
      /^STEP_NOT_FOUND/,
    );
    expect(await s.refused({ files: ['a.png'], test: 'PAY-999999' })).toMatch(
      /^RESULT_NOT_FOUND/,
    );
    expect(await s.refused({ files: ['a.png'], project: 'NOPE' })).toMatch(
      /^PROJECT_NOT_FOUND/,
    );
    const names = (n: number) =>
      Array.from({ length: n }, (_, i) => `${i}.png`);
    expect(await s.refused({ files: names(21) })).toMatch(/files/);

    // 20 per test, counting what is there
    const got = await s.links({ files: names(20) });
    await send(got.uploads[0].upload_url).expect(201);
    expect(await s.refused({ files: names(20) })).toMatch(
      /^TOO_MANY_ATTACHMENTS/,
    );
    await s.links({ files: names(19) });
  });

  it('a completed run takes no files, not even through an older link', async () => {
    const s = await setup();
    const got = await s.links({ files: ['a.png'] });
    const url = got.uploads[0].upload_url;
    await s.ok('runs', { command: 'complete', run: s.base.run });
    expect(await s.refused({ files: ['a.png'] })).toMatch(/^RUN_CLOSED/);
    expect(code(await send(url).expect(409))).toBe('RUN_CLOSED');
    await s.ok('runs', { command: 'reopen', run: s.base.run });
    await send(url).expect(201);
  });

  it('refuses CI runs, and tokens that may not write', async () => {
    const s = await setup();
    await ctx.db.execute(
      sql`update test_runs set kind = 'automated' where id = ${s.run.id}`,
    );
    expect(await s.refused({ files: ['a.png'] })).toMatch(/^RUN_NOT_MANUAL/);
    for (const scope of ['mcp:read', 'mcp:run']) {
      const res = await s.call(
        'results',
        { command: 'attachments_upload', ...s.base, files: ['a.png'] },
        await s.token(scope),
      );
      expect(res.isError).toBe(true);
      expect(res.text).not.toMatch(/upload_url/);
    }
  });

  it('a link stops working for someone who lost the right to write', async () => {
    const s = await setup();
    const got = await s.links({ files: ['a.png'] });
    const url = got.uploads[0].upload_url;
    const set = (role: string) =>
      ctx.db.execute(
        sql`update workspace_members set role = ${role}::member_role where user_id = ${s.owner.userId}`,
      );
    await set('viewer');
    expect(code(await send(url).expect(403))).toBe('INSUFFICIENT_ROLE');
    await set('member');
    await ctx.db.execute(
      sql`insert into project_members (project_id, workspace_id, user_id, role, hidden) values (${s.projectId}, ${s.owner.workspaceId}, ${s.owner.userId}, 'viewer', true)`,
    );
    expect(code(await send(url).expect(404))).toBe('UPLOAD_LINK_INVALID');
    await ctx.db.execute(
      sql`delete from workspace_members where user_id = ${s.owner.userId}`,
    );
    await send(url).expect(404);
    const files = await ctx.db.execute(sql`select 1 from result_attachments`);
    expect(files.rows).toHaveLength(0);
  });

  it('forgets expired links', async () => {
    const s = await setup();
    const store = ctx.app.get<{ links: Map<string, unknown> }>(
      EvidenceUploadsService,
    ).links;
    store.clear();
    await s.links({ files: ['a.png', 'b.png'] });
    expect(store.size).toBe(2);
    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now + 11 * 60_000);
    await s.links({ files: ['c.png'] });
    expect(store.size).toBe(1);
  });
});
