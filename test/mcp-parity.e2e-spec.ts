import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { MCP_TOOLS } from '../src/modules/mcp/mcp.catalog';
import { ScriptGenerationService } from '../src/modules/automation/services/script-generation.service';
import { ScriptPrService } from '../src/modules/automation/services/script-pr.service';
import { ScriptsService } from '../src/modules/automation/services/scripts.service';
import { ExplorerService } from '../src/modules/explorer/services/explorer.service';
import { FailureAnalysisService } from '../src/modules/failure-analysis/services/failure-analysis.service';
import { FlakyAnalysisService } from '../src/modules/failure-analysis/services/flaky-analysis.service';
import { HealingService } from '../src/modules/healing/services/healing.service';
import { PrActionsService } from '../src/modules/pr-impact/services/pr-actions.service';
import { PrImpactService } from '../src/modules/pr-impact/services/pr-impact.service';
import { PrProposalsService } from '../src/modules/pr-impact/services/pr-proposals.service';
import { ChangeSetsService } from '../src/modules/pr-impact/services/change-sets.service';
import { RequirementsService } from '../src/modules/requirements/services/requirements.service';
import { TestGenerationService } from '../src/modules/requirements/services/test-generation.service';
import { JiraImportService } from '../src/modules/bugs/services/jira-import.service';
import { TestSchedulesService } from '../src/modules/test-schedules/services/test-schedules.service';
import { VisualService } from '../src/modules/visual/services/visual.service';
import { VisualAnalysisService } from '../src/modules/visual/services/visual-analysis.service';
import { VisualCheckService } from '../src/modules/visual/services/visual-check.service';
import { createTestApp, sessionCookie, TEST_PASSWORD } from './test-app';

type Ctx = Awaited<ReturnType<typeof createTestApp>>;
type Reply = { result: { isError?: boolean; content: { text: string }[] } };

const PNG = Buffer.from('\x89PNG\r\n\x1a\nfake', 'latin1');
const ID = randomUUID();
const ID2 = randomUUID();

/** Arguments that pass the schema of every command; the ids belong to nothing. */
const ANY_ARGS: Record<string, Record<string, unknown>> = {
  projects: { name: 'Renamed', passed: ['ok'] },
  suites: { suite: ID, name: 'New', testomat_suites: ['a1'] },
  tests: {
    test: 'PAY-999',
    tests: ['PAY-999'],
    title: 'New test',
    version: 1,
    changes: { status: 'active' },
    status: 'active',
    items: [{ title: 'One' }],
  },
  tags: { tag: 'nope', name: 'fresh' },
  shared_steps: { shared_step: ID, title: 'Log in', steps: [{ action: 'Go' }] },
  environments: { preset: ID, name: 'Edge' },
  test_plans: { plan: ID, name: 'R1', runs: ['99'], run: '99' },
  run_groups: { group: ID, name: 'Client', kind: 'manual', suites: [ID] },
  runs: {
    run: '99',
    name: 'Night run',
    environment: 'staging',
    all: true,
    files: [{ name: 'a.xml', content: '<testsuite/>' }],
  },
  results: {
    run: '99',
    test: 'PAY-999',
    status: 'passed',
    step: 1,
    body: 'Hello',
    comment: ID,
    attachment: ID,
    files: ['a.png'],
  },
  requirements: {
    requirement: 'REQ-99',
    title: 'Refund',
    text: 'Users can refund within 30 days of the payment.',
    test: 'PAY-999',
    criteria_texts: ['Refund works'],
    generation: ID,
    accept: [ID],
    pages: [ID],
  },
  bugs: {
    bug: 'BUG-99',
    title: 'Broken',
    body: 'Hello',
    failure: 'FA-99',
    comment: ID,
    attachment: ID,
    files: ['a.png'],
    provider: 'jira',
    issue_keys: ['KAN-1'],
  },
  failures: {
    failure: 'FA-99',
    run: '99',
    test: 'PAY-999',
    status: 'resolved',
    assignee: 'me',
    auto_analyze: false,
  },
  scripts: {
    script: ID,
    job: ID,
    tests: ['PAY-999'],
    path: 'tests/a.spec.ts',
    content: 'x',
  },
  healing: { heal_event: ID, mode: 'off', candidate: ID },
  visual: { snapshot: ID, area: ID, x: 1, y: 1, w: 5, h: 5 },
  visual_site: {
    page_id: ID,
    check: ID,
    name: 'Home',
    url: 'https://example.com',
    every: 'off',
  },
  pull_requests: {
    pull_request: ID,
    proposed: [ID],
    with_pull_request: ID,
    block_merge: false,
  },
  repositories: {
    repository: ID,
    depends_on: ID,
    dependency: ID,
    name: 'be',
    github: 'acme/be',
  },
  schedules: {
    schedule: ID,
    name: 'Night',
    at_time: '01:00',
    timezone: 'Asia/Ho_Chi_Minh',
    days: [1],
  },
  test_report: {
    enabled: false,
    at_time: '08:00',
    timezone: 'Asia/Ho_Chi_Minh',
    days: [1],
    recipients: [],
    slack: false,
  },
  analytics: { days: 7 },
  notifications: {
    ids: [ID],
    events: [{ event: 'assigned', app: true, email: false }],
  },
  explorations: {
    exploration: ID,
    finding: ID,
    proposed_test: ID,
    // refused before any browser opens
    url: 'ftp://example.com',
    goal: 'Look around',
  },
};

const COMMANDS = MCP_TOOLS.filter((t) => t.name !== 'help').flatMap((t) =>
  t.commands.map((c) => ({ tool: t.name, ...c })),
);
/** About the person or the workspace, not about a project. */
const NO_PROJECT = new Set([
  'projects.list',
  'projects.create',
  'notifications.preferences',
  'notifications.update_preferences',
]);

/** The calls of these sweeps change nothing, so several go at once. */
async function sweep(work: (c: (typeof COMMANDS)[number]) => Promise<void>) {
  for (let i = 0; i < COMMANDS.length; i += 6)
    await Promise.all(COMMANDS.slice(i, i + 6).map(work));
}

describe('MCP does what the screens do (e2e)', () => {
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
    const ws = `/workspaces/${owner.workspaceId}`;
    const as = (
      cookie: string,
      method: 'get' | 'post' | 'patch',
      path: string,
    ) => ctx.http()[method](path).set('Cookie', cookie);
    const project = async (key: string) =>
      (
        await as(owner.cookie, 'post', `${ws}/projects`)
          .send({ key, name: `${key} project` })
          .expect(201)
      ).body.data.id as string;
    const payId = await project('PAY');
    const webId = await project('WEB');
    await as(owner.cookie, 'patch', `${ws}/mcp`)
      .send({ enabled: true, permission: 'write' })
      .expect(200);

    const token = async (projectId?: string) =>
      (
        await as(owner.cookie, 'post', `${ws}/api-tokens`)
          .send({ name: 'agent', scopes: ['mcp:write'], projectId })
          .expect(201)
      ).body.data.token as string;
    const bearer = await token();

    const call = async (
      tool: string,
      command: string,
      args: object = {},
      key = bearer,
    ) => {
      const res = await ctx
        .http()
        .post('/mcp')
        .set('Authorization', `Bearer ${key}`)
        .set('Accept', 'application/json, text/event-stream')
        .send({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: tool, arguments: { command, ...args } },
        })
        .expect(200);
      const { result } = res.body as Reply;
      return { isError: !!result.isError, text: result.content[0].text };
    };
    const ok = async (
      tool: string,
      command: string,
      args: object = {},
      key = bearer,
    ): Promise<any> => {
      const r = await call(tool, command, { project: 'PAY', ...args }, key);
      if (r.isError) throw new Error(`${tool} ${command}: ${r.text}`);
      return JSON.parse(r.text);
    };
    const refused = async (
      tool: string,
      command: string,
      args: object = {},
    ) => {
      const r = await call(tool, command, { project: 'PAY', ...args });
      if (!r.isError) throw new Error(`${tool} ${command} was not refused`);
      return r.text;
    };
    const test = async (title: string, suite?: string) =>
      (await ok('tests', 'create', { title, suite, status: 'active' }))
        .code as string;
    return {
      owner,
      ws,
      as,
      payId,
      webId,
      token,
      bearer,
      call,
      ok,
      refused,
      test,
    };
  }

  it('every command answers, or says in words why not', async () => {
    const { call } = await setup();
    const bad: string[] = [];
    for (const { tool, name } of COMMANDS) {
      // would archive the project the other calls use
      if (tool === 'projects' && name === 'archive') continue;
      const args = {
        ...(NO_PROJECT.has(`${tool}.${name}`) ? {} : { project: 'PAY' }),
        ...ANY_ARGS[tool],
      };
      const r = await call(tool, name, args);
      if (
        r.isError &&
        (!/^[A-Z_]+: /.test(r.text) || r.text.startsWith('INTERNAL_ERROR'))
      )
        bad.push(`${tool}.${name} → ${r.text.slice(0, 200)}`);
    }
    expect(bad).toEqual([]);
  }, 120_000);

  it('a viewer of the project changes nothing with a write connection', async () => {
    const { ws, as, owner, payId, call } = await setup();
    await as(owner.cookie, 'post', `${ws}/invitations`)
      .send({ email: 'vi@veriqa.test', role: 'member' })
      .expect(201);
    const joined = await ctx
      .http()
      .post('/auth/register')
      .send({
        name: 'Vi',
        email: 'vi@veriqa.test',
        password: TEST_PASSWORD,
        invitationToken: ctx.mailer.lastLinkToken('vi@veriqa.test'),
      })
      .expect(201);
    const cookie = sessionCookie(joined);
    await ctx.db.execute(sql`
      insert into project_members (project_id, workspace_id, user_id, role)
      select ${payId}, ${owner.workspaceId}, id, 'viewer' from users where email = 'vi@veriqa.test'`);
    // only admins make tokens, so theirs is handed over in the database
    const key = (
      await as(owner.cookie, 'post', `${ws}/api-tokens`)
        .send({ name: 'vi', scopes: ['mcp:write'] })
        .expect(201)
    ).body.data.token as string;
    await ctx.db.execute(sql`
      update api_tokens set created_by = (select id from users where email = 'vi@veriqa.test')
      where name = 'vi'`);
    await as(cookie, 'get', `/projects/${payId}`).expect(200);

    const wrong: string[] = [];
    await sweep(async ({ tool, name, access }) => {
      const id = `${tool}.${name}`;
      // their own star and notifications
      if (id === 'projects.star' || id.startsWith('notifications.')) return;
      const r = await call(
        tool,
        name,
        {
          ...(NO_PROJECT.has(id) ? {} : { project: 'PAY' }),
          ...ANY_ARGS[tool],
        },
        key,
      );
      const denied = r.isError && r.text.startsWith('INSUFFICIENT_ROLE');
      if ((access !== 'read') !== denied)
        wrong.push(`${id} (${access}) → ${r.text.slice(0, 160)}`);
    });
    // there is nothing to restore until the project is archived
    expect(wrong).toEqual([
      expect.stringMatching(/^projects\.restore .*PROJECT_NOT_FOUND/),
    ]);
    await call('projects', 'archive', { project: 'PAY' });
    expect(
      (await call('projects', 'restore', { project: 'PAY' }, key)).text,
    ).toMatch(/^(INSUFFICIENT_ROLE|PROJECT_NOT_FOUND)/);
  }, 120_000);

  it('a connection limited to one project reaches no other', async () => {
    const { token, payId, call } = await setup();
    const key = await token(payId);
    const open: string[] = [];
    await sweep(async ({ tool, name }) => {
      if (NO_PROJECT.has(`${tool}.${name}`)) return;
      const r = await call(
        tool,
        name,
        { project: 'WEB', ...ANY_ARGS[tool] },
        key,
      );
      if (!r.isError || !/NOT_FOUND/.test(r.text.split(':')[0]))
        open.push(`${tool}.${name} → ${r.text.slice(0, 160)}`);
    });
    expect(open).toEqual([]);
  }, 120_000);

  it('makes folders, suites and the run groups after them', async () => {
    const { ok, refused, test } = await setup();
    const suite = (name: string, kind: string, parent?: string) =>
      ok('suites', 'create', { name, kind, parent });
    await suite('client', 'folder');
    await suite('admin', 'folder');
    await suite('auth', 'folder', 'client');
    await suite('auth', 'folder', 'admin');
    await suite('Log in', 'suite', 'client/auth');
    expect(
      ((await ok('suites', 'list')) as { path: string }[])
        .map((s) => s.path)
        .sort(),
    ).toEqual([
      'admin',
      'admin/auth',
      'client',
      'client/auth',
      'client/auth/Log in',
    ]);
    expect(await refused('suites', 'get', { suite: 'auth' })).toMatch(
      /client\/auth/,
    );
    const code = await test('Signs in', 'client/auth/Log in');

    // folders only unless told otherwise, and again adds nothing
    expect(
      await ok('run_groups', 'create_from_suites', { kind: 'manual' }),
    ).toMatchObject({ created: 4, already_there: 0 });
    expect(
      await ok('run_groups', 'create_from_suites', { kind: 'manual' }),
    ).toMatchObject({ created: 0, already_there: 4 });
    expect(
      await ok('run_groups', 'create_from_suites', {
        kind: 'automated',
        suites: ['client'],
        include: 'all',
      }),
    ).toMatchObject({ created: 3 });

    const sub = await ok('run_groups', 'create', {
      name: 'Sprint 1',
      kind: 'manual',
      parent: 'client/auth',
    });
    const run = await ok('runs', 'create', {
      name: 'By hand',
      environment: 'staging',
      tests: [code],
      group: 'client/auth/Sprint 1',
    });
    const groups = (await ok('run_groups', 'list', { kind: 'manual' })) as {
      id: string;
    }[];
    expect(groups.find((g) => g.id === sub.id)).toMatchObject({
      path: 'client/auth/Sprint 1',
      runs: 1,
    });

    const inGroup = async (group: string) =>
      (await ok('runs', 'list', { group, kind: 'manual' })).total as number;
    expect(await inGroup('client/auth/Sprint 1')).toBe(1);
    expect(await inGroup('none')).toBe(0);
    await ok('runs', 'update', { run: String(run.run), group: 'none' });
    expect(await inGroup('none')).toBe(1);
    // a manual run does not go into a group of CI runs
    const ci = (await ok('run_groups', 'list', { kind: 'automated' }))[0].id;
    expect(
      await refused('runs', 'update', { run: String(run.run), group: ci }),
    ).toMatch(/RUN_GROUP|NOT_FOUND/);

    await ok('run_groups', 'update', { group: sub.id, name: 'Sprint 2' });
    await ok('run_groups', 'delete', { group: 'client', kind: 'manual' });
    expect(
      (
        (await ok('run_groups', 'list', { kind: 'manual' })) as {
          path: string;
        }[]
      ).map((g) => g.path),
    ).toEqual(expect.not.arrayContaining(['client/auth/Sprint 2']));
  });

  it('plans, shared steps, environments, analytics and notifications', async () => {
    const { ok, refused, test } = await setup();
    const code = await test('Pays');
    const run = await ok('runs', 'create', {
      name: 'Release run',
      environment: 'staging',
      tests: [code],
    });
    const plan = await ok('test_plans', 'create', {
      name: 'R1',
      target_version: '1.0',
      due_date: '2027-01-31',
    });
    await ok('test_plans', 'add_runs', {
      plan: plan.id,
      runs: [String(run.run)],
    });
    expect(JSON.stringify(await ok('test_plans', 'list'))).toContain(run.id);
    await ok('test_plans', 'remove_run', {
      plan: plan.id,
      run: String(run.run),
    });
    expect(JSON.stringify(await ok('test_plans', 'list'))).not.toContain(
      run.id,
    );
    await ok('test_plans', 'delete', { plan: plan.id });
    expect(
      await refused('test_plans', 'update', { plan: 'x', name: 'y' }),
    ).toMatch(/NOT_FOUND/);

    const steps = await ok('shared_steps', 'create', {
      title: 'Log in',
      steps: [{ action: 'Open /login', expected: 'Form' }],
    });
    await ok('shared_steps', 'update', {
      shared_step: steps.id,
      title: 'Sign in',
    });
    expect(JSON.stringify(await ok('shared_steps', 'list'))).toContain(
      'Sign in',
    );
    await ok('shared_steps', 'delete', { shared_step: steps.id });

    const env = await ok('environments', 'create', {
      name: 'Chrome staging',
      environment: 'staging',
      browser: 'chrome',
      variables: { LOCALE: 'vi' },
    });
    expect(JSON.stringify(await ok('environments', 'list'))).toContain(
      'LOCALE',
    );
    await ok('environments', 'delete', { preset: env.id });

    for (const c of ['overview', 'quality', 'loose_tests', 'attention'])
      await ok('analytics', c, {});
    expect(await refused('analytics', 'quality', { days: 91 })).toMatch(/90/);
    await ok('notifications', 'list');
    await ok('notifications', 'read');
    await ok('test_report', 'preview');
  });

  it('results and bugs: comments, files, reports from a failed test', async () => {
    const { ok, refused, test, as, owner, payId } = await setup();
    const code = await test('Pays');
    const run = String(
      (
        await ok('runs', 'create', {
          name: 'By hand',
          environment: 'staging',
          tests: [code],
        })
      ).run,
    );
    const one = { run, test: code };
    await ok('results', 'comment', { ...one, body: 'First' });
    await ok('results', 'update', {
      ...one,
      status: 'failed',
      actual_result: 'Error 500',
    });
    const comments = async () =>
      (await ok('results', 'get', one)).comments as {
        id: string;
        body: string;
      }[];
    const [first] = await comments();
    await ok('results', 'update_comment', {
      ...one,
      comment: first.id,
      body: 'Edited',
    });
    expect((await comments())[0].body).toBe('Edited');
    await ok('results', 'delete_comment', { ...one, comment: first.id });
    expect(await comments()).toEqual([]);
    expect(
      await refused('results', 'delete_comment', {
        ...one,
        comment: first.id,
      }),
    ).toMatch(/NOT_FOUND/);

    // a bug from the failed test brings its text along; a draft saves nothing
    const draft = await ok('bugs', 'draft', one);
    expect(JSON.stringify(draft)).toContain('Error 500');
    expect((await ok('bugs', 'list')).total).toBe(0);
    expect(await refused('bugs', 'draft')).toMatch(/failure/);
    const { bug } = await ok('bugs', 'create', one);
    expect(JSON.stringify(await ok('bugs', 'get', { bug }))).toContain(
      'Error 500',
    );

    // files go through one-time links, as for results
    const link = await ok('bugs', 'attachments_upload', {
      bug,
      files: ['ảnh lỗi.png'],
    });
    const path = new URL(link.uploads[0].upload_url).pathname.replace(
      /^.*(?=\/uploads\/)/,
      '',
    );
    await ctx.http().post(path).attach('file', PNG, 'x.png').expect(201);
    await ctx.http().post(path).attach('file', PNG, 'x.png').expect(404);
    const files = (await ok('bugs', 'get', { bug })).attachments as {
      id: string;
      name: string;
    }[];
    expect(files.map((f) => f.name)).toEqual(['ảnh lỗi.png']);
    await ok('bugs', 'delete_attachment', { bug, attachment: files[0].id });

    await ok('bugs', 'comment', { bug, body: 'Seen' });
    const seen = (await ok('bugs', 'get', { bug })).comments[0].id as string;
    await ok('bugs', 'delete_comment', { bug, comment: seen });

    const activity = await ok('runs', 'activity', { run });
    expect(JSON.stringify(activity)).toContain('Failed');
    expect(activity[0].createdAt).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    await ok('runs', 'complete', { run });
    const { url } = await ok('runs', 'share', { run });
    expect(url).toMatch(/\/share\/run\//);
    await as(owner.cookie, 'get', `/projects/${payId}/runs`).expect(200);
  });

  it('imports JUnit files, brings test cases and versions back', async () => {
    const { ok, refused, test } = await setup();
    const xml = `<testsuite name="cart"><testcase name="adds"/><testcase name="pays"><failure message="boom"/></testcase></testsuite>`;
    await ok('runs', 'import_junit', {
      name: 'Nightly',
      files: [{ name: 'báo cáo.xml', content: xml }],
    });
    expect((await ok('runs', 'list', { kind: 'automated' })).total).toBe(1);
    expect(
      await refused('runs', 'import_junit', {
        files: [{ name: 'a.xml', content: 'nope' }],
      }),
    ).toMatch(/JUNIT|XML/i);

    const [a, b] = [await test('One'), await test('Two')];
    await ok('tests', 'update', { test: a, title: 'One changed' });
    const back = await ok('tests', 'restore_version', { test: a, version: 1 });
    expect(back.title).toBe('One');
    await ok('tests', 'bulk_delete', { tests: [a, b] });
    expect((await ok('tests', 'deleted')).total).toBe(2);
    expect((await ok('tests', 'list')).total).toBe(0);
    await ok('tests', 'bulk_restore', { tests: [a, b] });
    expect((await ok('tests', 'list')).total).toBe(2);
    await ok('tests', 'results', { test: a });
  });

  it('changes and archives projects', async () => {
    const { ok, refused, call } = await setup();
    await ok('projects', 'update', { description: 'Money', stack: ['NestJS'] });
    await ok('projects', 'update_statuses', { passed: ['ok', 'done'] });
    expect((await ok('projects', 'statuses')).passed).toEqual(['ok', 'done']);
    await ok('projects', 'star');
    await ok('projects', 'archive');
    const keys = async (archived?: boolean) =>
      (
        JSON.parse((await call('projects', 'list', { archived })).text) as {
          key: string;
        }[]
      ).map((p) => p.key);
    expect(await keys()).toEqual(['WEB']);
    expect(await keys(true)).toEqual(['PAY']);
    expect(await refused('tests', 'list')).toMatch(/NOT_FOUND/);
    await ok('projects', 'restore');
    expect((await keys()).sort()).toEqual(['PAY', 'WEB']);
  });

  it('a switched-off analyze is not reached through another command', async () => {
    const { ws, as, owner, refused } = await setup();
    await as(owner.cookie, 'patch', `${ws}/mcp`)
      .send({ disabledTools: ['requirements.analyze'] })
      .expect(200);
    for (const [command, args] of [
      ['create', { title: 'T', text: 'Some text' }],
      ['import_notion', { pages: [ID] }],
    ] as const)
      expect(
        await refused('requirements', command, { ...args, analyze: true }),
      ).toMatch(/INSUFFICIENT_ROLE/);
  });

  it('hands the arguments of AI, CI and GitHub commands to the right service', async () => {
    const { ok, payId, owner, test } = await setup();
    const code = await test('Pays');
    const caseId = await ctx.db
      .execute(sql`select id from test_cases limit 1`)
      .then((r) => r.rows[0].id as string);
    await ok('suites', 'create', { name: 'auth', kind: 'folder' });
    const suiteId = (await ok('suites', 'list'))[0].id as string;
    const req = await ok('requirements', 'create', {
      title: 'Refund',
      text: 'Users can refund within 30 days of the payment.',
    });
    const reqId = await ctx.db
      .execute(sql`select id from requirements limit 1`)
      .then((r) => r.rows[0].id as string);
    const m = expect.objectContaining({ userId: owner.userId });
    const has = (o: object): unknown => expect.objectContaining(o);

    const rows: [any, string, unknown[], string, string, object][] = [
      [
        ScriptGenerationService,
        'start',
        [
          m,
          payId,
          has({ caseIds: [caseId], path: 'tests/a.spec.ts', useRepo: false }),
        ],
        'scripts',
        'generate',
        { tests: [code], path: 'tests/a.spec.ts', use_repo: false },
      ],
      [
        ScriptsService,
        'update',
        [payId, ID, has({ content: 'x' })],
        'scripts',
        'update',
        { script: ID, content: 'x' },
      ],
      [
        ScriptsService,
        'approve',
        [m, payId, ID],
        'scripts',
        'approve',
        { script: ID },
      ],
      [
        ScriptPrService,
        'open',
        [payId, ID],
        'scripts',
        'open_pull_request',
        { script: ID },
      ],
      [
        ScriptPrService,
        'run',
        [payId, ID, owner.userId],
        'scripts',
        'run',
        { script: ID },
      ],
      [HealingService, 'scan', [m, payId], 'healing', 'scan', {}],
      [
        HealingService,
        'approve',
        [payId, ID, owner.userId, ID2],
        'healing',
        'approve',
        { heal_event: ID, candidate: ID2 },
      ],
      [
        HealingService,
        'approve',
        [payId, ID, owner.userId, undefined],
        'healing',
        'approve',
        { heal_event: ID },
      ],
      [
        HealingService,
        'verify',
        [payId, ID, owner.userId, 'firefox'],
        'healing',
        'verify',
        { heal_event: ID, browser: 'firefox' },
      ],
      [
        VisualService,
        'approve',
        [m, payId, ID],
        'visual',
        'approve',
        { snapshot: ID },
      ],
      [
        VisualService,
        'reject',
        [m, payId, ID],
        'visual',
        'reject',
        { snapshot: ID },
      ],
      [
        VisualService,
        'addMask',
        [m, payId, ID, has({ x: 1, y: 2, w: 3, h: 4 })],
        'visual',
        'ignore_area',
        { snapshot: ID, x: 1, y: 2, w: 3, h: 4 },
      ],
      [
        VisualService,
        'deleteMask',
        [payId, ID, ID2],
        'visual',
        'delete_ignored_area',
        { snapshot: ID, area: ID2 },
      ],
      [
        VisualAnalysisService,
        'analyze',
        [m, payId, ID],
        'visual',
        'analyze',
        { snapshot: ID },
      ],
      [
        VisualCheckService,
        'approveNew',
        [m, payId, ID],
        'visual_site',
        'approve_new',
        { check: ID },
      ],
      [PrImpactService, 'sync', [payId], 'pull_requests', 'sync', {}],
      [
        PrImpactService,
        'analyzeInBackground',
        [m, payId, ID],
        'pull_requests',
        'analyze',
        { pull_request: ID },
      ],
      [
        PrActionsService,
        'run',
        [payId, ID, owner.userId],
        'pull_requests',
        'run_tests',
        { pull_request: ID },
      ],
      [
        PrActionsService,
        'comment',
        [payId, ID],
        'pull_requests',
        'comment',
        { pull_request: ID },
      ],
      [
        PrActionsService,
        'status',
        [payId, ID],
        'pull_requests',
        'set_status',
        { pull_request: ID },
      ],
      [
        ExplorerService,
        'start',
        [
          m,
          payId,
          has({
            url: 'https://example.com',
            maxSteps: 5,
            blockedWords: ['pay'],
          }),
        ],
        'explorations',
        'start',
        {
          url: 'https://example.com',
          goal: 'Look around',
          max_steps: 5,
          blocked_words: ['pay'],
        },
      ],
      [
        ExplorerService,
        'dismiss',
        [payId, ID, ID2, true],
        'explorations',
        'dismiss',
        { exploration: ID, finding: ID2 },
      ],
      [
        ExplorerService,
        'dismiss',
        [payId, ID, ID2, false],
        'explorations',
        'restore',
        { exploration: ID, finding: ID2 },
      ],
      [
        ExplorerService,
        'addCase',
        [m, payId, ID, ID2],
        'explorations',
        'accept_test',
        { exploration: ID, proposed_test: ID2 },
      ],
      [
        TestGenerationService,
        'generate',
        [m, payId, reqId, has({ maxCases: 5, kinds: ['positive'] })],
        'requirements',
        'generate',
        { requirement: req.requirement, max_cases: 5, kinds: ['positive'] },
      ],
      [
        TestGenerationService,
        'review',
        [m, payId, ID, has({ accept: [ID2], suiteId, status: 'draft' })],
        'requirements',
        'review_generated',
        { generation: ID, accept: [ID2], suite: 'auth' },
      ],
      [
        RequirementsService,
        'importFromNotion',
        [m, payId, has({ pageIds: [ID], autoAnalyze: false })],
        'requirements',
        'import_notion',
        { pages: [ID] },
      ],
      [
        FlakyAnalysisService,
        'analyze',
        [m, payId, caseId],
        'failures',
        'flaky_analyze',
        { test: code },
      ],
      [
        FailureAnalysisService,
        'setSettings',
        [m, payId, has({ maxGroupsPerRun: 7 })],
        'failures',
        'update_settings',
        { max_groups_per_run: 7 },
      ],
      [
        JiraImportService,
        'import',
        [m, payId, has({ keys: ['KAN-1'] })],
        'bugs',
        'jira_import',
        { issue_keys: ['KAN-1'] },
      ],
      [
        TestSchedulesService,
        'create',
        [
          m,
          payId,
          has({
            name: 'Night',
            atTime: '01:00',
            days: [1, 2],
            suiteIds: [suiteId],
          }),
        ],
        'schedules',
        'create',
        {
          name: 'Night',
          at_time: '01:00',
          timezone: 'Asia/Ho_Chi_Minh',
          days: [1, 2],
          suites: ['auth'],
        },
      ],
      [
        TestSchedulesService,
        'runNow',
        [m, payId, ID],
        'schedules',
        'run',
        { schedule: ID },
      ],
    ];
    for (const [service, method, expected, tool, command, args] of rows) {
      const spy = jest
        .spyOn(ctx.app.get<object>(service, { strict: false }), method as never)
        .mockResolvedValue({ id: ID, status: 'queued' } as never);
      await ok(tool, command, args);
      expect([tool, command, spy.mock.calls]).toEqual([
        tool,
        command,
        [expected],
      ]);
      spy.mockRestore();
    }

    // proposals: some, or all that are left
    const get = jest
      .spyOn(ctx.app.get(PrImpactService, { strict: false }), 'get')
      .mockResolvedValue({} as never);
    const proposals = ctx.app.get(PrProposalsService, { strict: false });
    const one = jest.spyOn(proposals, 'accept').mockResolvedValue({} as never);
    const all = jest
      .spyOn(proposals, 'acceptAll')
      .mockResolvedValue({} as never);
    await ok('pull_requests', 'accept_tests', {
      pull_request: ID,
      proposed: [ID2],
    });
    expect(one.mock.calls).toEqual([[m, payId, ID, ID2]]);
    expect(all).not.toHaveBeenCalled();
    await ok('pull_requests', 'accept_tests', { pull_request: ID });
    expect(all.mock.calls).toEqual([[m, payId, ID]]);
    const join = jest
      .spyOn(ctx.app.get(ChangeSetsService, { strict: false }), 'join')
      .mockResolvedValue({} as never);
    await ok('pull_requests', 'group', {
      pull_request: ID,
      with_pull_request: ID2,
    });
    expect(join.mock.calls).toEqual([[payId, ID, ID2]]);
    for (const x of [get, one, all, join]) x.mockRestore();
  });
});
