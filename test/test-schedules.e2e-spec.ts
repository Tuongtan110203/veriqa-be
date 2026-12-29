import { sql } from 'drizzle-orm';
import { grepForTag } from '../src/modules/executions/ci-selection';
import { GithubCiClient } from '../src/modules/executions/github-ci-client';
import { SlackClient } from '../src/modules/integrations/slack-client';
import { ScheduleClockService } from '../src/modules/test-schedules/services/schedule-clock.service';
import { nextAt } from '../src/modules/test-schedules/when';
import { PlanLimitsService } from '../src/modules/workspaces/services/plan-limits.service';
import { createTestApp, type ErrorBody } from './test-app';
import { reportText } from '../src/modules/test-schedules/report-text';
import type { Report } from '../src/modules/test-schedules/services/test-report.service';
import { MailTemplates } from '../src/modules/mail/mail-templates';
import {
  notStartedText,
  scheduledTests,
  startedText,
} from '../src/modules/test-schedules/schedule-text';

jest.setTimeout(60_000);

const HOUR = 3_600_000;
const HOOK = 'https://hooks.slack.com/services/T000/B000/abcDEF123';
const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];

describe('When a schedule is due', () => {
  const next = (
    after: string,
    atTime: string,
    timezone: string,
    days = EVERY_DAY,
  ) => nextAt({ atTime, timezone, days }, new Date(after)).toISOString();

  it('reads the time in its own zone, today or tomorrow', () => {
    const vn = 'Asia/Ho_Chi_Minh';
    expect(next('2026-12-24T17:59:59Z', '01:00', vn)).toBe(
      '2026-12-24T18:00:00.000Z',
    );
    // exactly now counts as done: the next one is tomorrow
    expect(next('2026-12-24T18:00:00Z', '01:00', vn)).toBe(
      '2026-12-25T18:00:00.000Z',
    );
    expect(next('2026-12-31T23:30:00Z', '00:15', 'UTC')).toBe(
      '2027-01-01T00:15:00.000Z',
    );
  });

  it('only runs on its days, counted in its own zone', () => {
    // Friday 25 December 2026, already Saturday in Auckland
    const now = '2026-12-25T12:00:00Z';
    expect(next(now, '01:00', 'UTC', [1])).toBe('2026-12-28T01:00:00.000Z');
    expect(next(now, '13:00', 'UTC', [5])).toBe('2026-12-25T13:00:00.000Z');
    expect(next(now, '11:00', 'UTC', [5])).toBe('2027-01-01T11:00:00.000Z');
    expect(next(now, '09:00', 'Pacific/Auckland', [6])).toBe(
      '2026-12-25T20:00:00.000Z',
    );
    expect(next(now, '09:00', 'UTC', [7])).toBe('2026-12-27T09:00:00.000Z');
  });

  it('keeps the local time when the clocks change', () => {
    const berlin = 'Europe/Berlin';
    // summer time starts 29 March 2026 at 02:00, ends 25 October 2026 at 03:00
    expect(next('2026-03-28T12:00:00Z', '08:00', berlin)).toBe(
      '2026-03-29T06:00:00.000Z',
    );
    expect(next('2026-10-24T12:00:00Z', '08:00', berlin)).toBe(
      '2026-10-25T07:00:00.000Z',
    );
    // 02:30 does not exist that night: it runs once, close to it, and the day after as usual
    const odd = next('2026-03-28T12:00:00Z', '02:30', berlin);
    expect(['2026-03-29T00:30:00.000Z', '2026-03-29T01:30:00.000Z']).toContain(
      odd,
    );
    expect(next(odd, '02:30', berlin)).toBe('2026-03-30T00:30:00.000Z');
  });
});

describe('What Slack is told about a scheduled run', () => {
  const project = { id: 'p1', key: 'SAV', name: 'Savoy <!channel>' };
  const none = { suites: [], pattern: null };

  it('says which tests run, and how many only when that is known', () => {
    const suites = ['Login', 'Checkout', 'Payment'];
    expect(scheduledTests({ ...none, suites, tests: 42 })).toBe(
      'Login, Checkout, Payment · 42 tests',
    );
    expect(
      scheduledTests({ ...none, suites: [...suites, 'A', 'B'], tests: 1 }),
    ).toBe('Login, Checkout, Payment +2 · 1 test');
    expect(scheduledTests({ ...none, suites: ['Login'] })).toBe('Login');
    expect(scheduledTests({ ...none, tag: 'smoke', pattern: '@smoke' })).toBe(
      'tests tagged @smoke',
    );
    expect(scheduledTests({ ...none, pattern: 'checkout' })).toBe(
      'tests matching "checkout"',
    );
    expect(scheduledTests(none)).toBe("the workflow's default tests");
  });

  it('is the text that was agreed on, with names that cannot mention or link', () => {
    const run = {
      id: 'r1',
      number: 87,
      name: 'Nightly & more',
      environment: 'staging',
      branch: 'main',
    };
    expect(startedText(project, run, 'Login · 2 tests', 'https://v.test')).toBe(
      [
        ':large_blue_circle: *Scheduled run started* — Savoy &lt;!channel&gt; (SAV)',
        '#87 Nightly &amp; more · staging · main',
        'Running: Login · 2 tests',
        '<https://v.test/executions/r1?project=p1|Open in Veriqa>',
      ].join('\n'),
    );
    const failed = (reason: string, branch: string | null) =>
      notStartedText(
        project,
        { name: 'Nightly', branch },
        reason,
        'https://v.test',
      );
    expect(failed(' GitHub refused\nthe <token> ', 'main')).toBe(
      [
        ':red_circle: *Scheduled run could not start* — Savoy &lt;!channel&gt; (SAV)',
        'Nightly · main',
        'Reason: GitHub refused the &lt;token&gt;',
        '<https://v.test/executions?project=p1&schedules=1|Open schedules>',
      ].join('\n'),
    );
    expect(failed('x'.repeat(300), null)).toContain(
      `\nNightly\nReason: ${'x'.repeat(300)}\n`,
    );
    expect(failed('x'.repeat(301), null)).toContain(`${'x'.repeat(300)}…\n`);
  });
});

describe('Scheduled test runs and the test report (e2e)', () => {
  const github = {
    dispatches: [] as { ref: string; inputs?: Record<string, string> }[],
    fail: null as Error | null,
    getViewer: () =>
      Promise.resolve({ login: 'bot', name: null, avatarUrl: null }),
    listWorkflows: () => Promise.resolve([]),
    dispatchWorkflow(o: { ref: string; inputs?: Record<string, string> }) {
      if (github.fail) return Promise.reject(github.fail);
      github.dispatches.push({ ref: o.ref, inputs: o.inputs });
      return Promise.resolve();
    },
  };
  const slack = {
    sent: [] as string[],
    fail: null as string | null,
    post(_url: string, text: string) {
      if (slack.fail) return Promise.reject(new Error(slack.fail));
      slack.sent.push(text);
      return Promise.resolve();
    },
  };
  let t: Awaited<ReturnType<typeof createTestApp>>;
  let clock: ScheduleClockService;

  beforeAll(async () => {
    t = await createTestApp((b) =>
      b
        .overrideProvider(GithubCiClient)
        .useValue(github)
        .overrideProvider(SlackClient)
        .useValue(slack),
    );
    clock = t.app.get(ScheduleClockService);
  });
  beforeEach(async () => {
    await t.reset();
    github.dispatches.length = 0;
    github.fail = null;
    slack.sent.length = 0;
    slack.fail = null;
  });
  afterEach(() => {
    t.app.get(PlanLimitsService).enabled = false;
  });
  afterAll(() => t.app.close());

  type Who = { cookie: string; userId: string };
  const as = (who: Who) => {
    const send = (
      method: 'get' | 'post' | 'put' | 'patch' | 'delete',
      url: string,
      body?: object,
    ) => t.http()[method](url).set('Cookie', who.cookie).send(body);
    return {
      get: (url: string) => send('get', url),
      post: (url: string, body?: object) => send('post', url, body),
      put: (url: string, body?: object) => send('put', url, body),
      patch: (url: string, body?: object) => send('patch', url, body),
      delete: (url: string) => send('delete', url),
    };
  };
  const code = (res: { body: unknown }) => (res.body as ErrorBody).error.code;

  async function setup({ ci = true } = {}) {
    const owner = await t.signUp('Olivia', 'olivia@veriqa.test');
    const ws = owner.workspaceId;
    const join = async (name: string, role: string) => {
      const email = `${name.toLowerCase()}@veriqa.test`;
      const who = await t.signUp(name, email);
      await t.db.execute(
        sql`insert into workspace_members (workspace_id, user_id, role) values (${ws}, ${who.userId}, ${role}::member_role)`,
      );
      return { ...who, email };
    };
    const dev = await join('Minh', 'member');
    const viewer = await join('Vera', 'viewer');
    const outsider = await t.signUp('Otto', 'otto@veriqa.test');
    const project = await as(owner)
      .post(`/workspaces/${ws}/projects`, { key: 'PAY', name: 'Payments' })
      .expect(201);
    const projectId = project.body.data.id as string;
    if (ci)
      await as(owner)
        .put(`/projects/${projectId}/ci-connection`, {
          repoOwner: 'acme',
          repoName: 'web',
          workflowId: 'playwright.yml',
          defaultBranch: 'main',
          githubToken: 'github_pat_secret_1234',
        })
        .expect(200);
    t.mailer.sent.length = 0;
    return {
      ws,
      projectId,
      owner,
      dev,
      viewer,
      outsider,
      schedules: `/projects/${projectId}/test-schedules`,
      report: `/projects/${projectId}/test-report`,
    };
  }
  type Ctx = Awaited<ReturnType<typeof setup>>;

  const NIGHTLY = {
    name: 'Nightly regression',
    atTime: '01:00',
    timezone: 'Asia/Ho_Chi_Minh',
    days: EVERY_DAY,
  };
  const REPORT = {
    enabled: true,
    atTime: '08:00',
    timezone: 'Asia/Ho_Chi_Minh',
    days: [1, 2, 3, 4, 5],
    recipients: [] as string[],
    slack: false,
  };
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const makeDue = (table: 'schedules' | 'reports', lateMs = 60_000) =>
    t.db.execute(
      table === 'schedules'
        ? sql`update test_schedules set next_run_at = ${ago(lateMs)}`
        : sql`update test_reports set next_send_at = ${ago(lateMs)}`,
    );

  /** A finished CI run with these results, `hours` ago. */
  async function run(
    c: Ctx,
    hours: number,
    results: Record<string, string>,
    {
      branch = 'main',
      browser = 'chromium',
      quarantined = [] as string[],
    } = {},
  ) {
    const failed = Object.values(results).includes('failed');
    const at = ago(hours * HOUR);
    const res = await t.db.execute<{ id: string }>(sql`
      insert into test_runs (project_id, number, name, kind, status, trigger, environment, branch, total, passed, failed, finished_at, created_at)
      values (${c.projectId}, (select coalesce(max(number), 0) + 1 from test_runs where project_id = ${c.projectId}),
        'E2E', 'automated', ${failed ? 'failed' : 'passed'}, 'ci', 'staging', ${branch}, ${Object.keys(results).length},
        ${Object.values(results).filter((s) => s === 'passed').length}, ${Object.values(results).filter((s) => s === 'failed').length}, ${at}, ${at})
      returning id`);
    const runId = res.rows[0].id;
    for (const [title, status] of Object.entries(results))
      await t.db.execute(sql`
        insert into test_results (project_id, run_id, title, suite_name, file_path, browser, status, error_message, quarantined)
        values (${c.projectId}, ${runId}, ${title}, 'Checkout', 'tests/pay.spec.ts', ${browser}, ${status}::test_result,
          ${status === 'failed' ? `Error: ${title} is <b>broken</b>\nsecond line` : null}, ${quarantined.includes(title)})`);
    return runId;
  }

  // ── schedules ──
  it('creates, changes and deletes schedules', async () => {
    const c = await setup();
    const made = await as(c.dev)
      .post(c.schedules, {
        ...NIGHTLY,
        name: '  Nightly regression ',
        days: [5, 1],
        branch: '  ',
        grep: ' @smoke ',
      })
      .expect(201);
    expect(made.body.data).toMatchObject({
      name: 'Nightly regression',
      enabled: true,
      atTime: '01:00',
      timezone: 'Asia/Ho_Chi_Minh',
      days: [1, 5],
      branch: null,
      grep: '@smoke',
      lastRunAt: null,
      lastRun: null,
      lastError: null,
      updatedBy: 'Minh',
    });
    const { id, nextRunAt } = made.body.data as {
      id: string;
      nextRunAt: string;
    };
    expect(Date.parse(nextRunAt)).toBeGreaterThan(Date.now());
    expect(new Date(nextRunAt).getUTCHours()).toBe(18);

    const changed = await as(c.owner)
      .patch(`${c.schedules}/${id}`, {
        atTime: '23:30',
        enabled: false,
        grep: null,
      })
      .expect(200);
    expect(changed.body.data).toMatchObject({
      name: 'Nightly regression',
      enabled: false,
      atTime: '23:30',
      days: [1, 5],
      grep: null,
      updatedBy: 'Olivia',
    });
    expect(new Date(changed.body.data.nextRunAt as string).getUTCHours()).toBe(
      16,
    );
    expect(
      (await as(c.viewer).get(c.schedules).expect(200)).body.data,
    ).toHaveLength(1);

    await as(c.dev).delete(`${c.schedules}/${id}`).expect(204);
    expect(
      code(await as(c.dev).delete(`${c.schedules}/${id}`).expect(404)),
    ).toBe('TEST_SCHEDULE_NOT_FOUND');
    expect((await as(c.dev).get(c.schedules)).body.data).toEqual([]);
  });

  it('refuses times, zones and days that do not exist', async () => {
    const c = await setup();
    for (const [field, value] of [
      ['name', ''],
      ['name', 'x'.repeat(81)],
      ['atTime', '24:00'],
      ['atTime', '7:00'],
      ['atTime', '12:60'],
      ['timezone', 'Mars/Phobos'],
      ['timezone', ''],
      ['days', []],
      ['days', [0]],
      ['days', [8]],
      ['days', [1, 1]],
      ['days', ['1']],
      ['days', [1.5]],
      ['branch', 'x'.repeat(201)],
      ['grep', 5],
      ['enabled', 'yes'],
      ['projectId', c.projectId],
    ] as const) {
      const res = await as(c.dev)
        .post(c.schedules, { ...NIGHTLY, [field]: value })
        .expect(400);
      expect(code(res)).toBe('VALIDATION_FAILED');
      expect(
        Object.keys((res.body as ErrorBody).error.details ?? {}),
      ).toContain(field);
    }
    for (const missing of ['name', 'atTime', 'timezone', 'days'])
      await as(c.dev)
        .post(c.schedules, { ...NIGHTLY, [missing]: undefined })
        .expect(400);
    for (const atTime of ['00:00', '23:59'])
      await as(c.dev)
        .post(c.schedules, { ...NIGHTLY, atTime })
        .expect(201);
  });

  it('stops at ten schedules and needs a connected repository', async () => {
    const none = await setup({ ci: false });
    expect(
      code(await as(none.dev).post(none.schedules, NIGHTLY).expect(404)),
    ).toBe('CI_NOT_CONNECTED');

    await t.reset();
    const c = await setup();
    for (let i = 0; i < 10; i++)
      await as(c.dev).post(c.schedules, NIGHTLY).expect(201);
    expect(code(await as(c.dev).post(c.schedules, NIGHTLY).expect(409))).toBe(
      'TEST_SCHEDULE_LIMIT',
    );
  });

  it('lets members write, viewers read, and hides everything from outsiders and other projects', async () => {
    const c = await setup();
    const { id } = (await as(c.dev).post(c.schedules, NIGHTLY)).body.data as {
      id: string;
    };
    const one = `${c.schedules}/${id}`;
    const report = { ...REPORT, recipients: [c.dev.userId] };
    await t.http().get(c.schedules).expect(401);
    await as(c.viewer).get(c.report).expect(200);
    await as(c.viewer).get(`${c.report}/preview`).expect(200);
    for (const [who, status] of [
      [c.viewer, 403],
      [c.outsider, 404],
    ] as const) {
      await as(who).post(c.schedules, NIGHTLY).expect(status);
      await as(who).patch(one, { enabled: false }).expect(status);
      await as(who).post(`${one}/run`).expect(status);
      await as(who).delete(one).expect(status);
      await as(who).put(c.report, report).expect(status);
      await as(who).post(`${c.report}/send-test`).expect(status);
    }
    for (const url of [c.schedules, c.report, `${c.report}/preview`])
      await as(c.outsider).get(url).expect(404);

    // a schedule is only found through its own project
    const other = await as(c.outsider)
      .post(`/workspaces/${c.outsider.workspaceId}/projects`, {
        key: 'OTH',
        name: 'Other',
      })
      .expect(201);
    const theirs = `/projects/${other.body.data.id}/test-schedules/${id}`;
    await as(c.outsider).patch(theirs, { enabled: false }).expect(404);
    await as(c.outsider).post(`${theirs}/run`).expect(404);
    await as(c.outsider).delete(theirs).expect(404);
    await as(c.dev).patch(`${c.schedules}/nope`, {}).expect(404);
    expect(github.dispatches).toHaveLength(0);
    expect((await as(c.dev).get(c.schedules)).body.data).toHaveLength(1);
  });

  it('starts the workflow on time, once, and the results land in that run', async () => {
    const c = await setup();
    await as(c.dev)
      .post(c.schedules, { ...NIGHTLY, branch: 'develop', grep: '@smoke' })
      .expect(201);
    await clock.tick(); // not due yet
    expect(github.dispatches).toHaveLength(0);

    await makeDue('schedules');
    await Promise.all([clock.tick(), clock.tick()]);
    await clock.tick();
    expect(github.dispatches).toEqual([
      {
        ref: 'develop',
        inputs: { grep: grepForTag('smoke'), run_name: NIGHTLY.name },
      },
    ]);
    const [s] = (await as(c.dev).get(c.schedules)).body.data;
    expect(Date.parse(s.nextRunAt)).toBeGreaterThan(Date.now());
    expect(s).toMatchObject({
      lastError: null,
      lastRun: { status: 'queued', total: 0 },
    });

    const token = await as(c.owner)
      .post(`/workspaces/${c.ws}/api-tokens`, {
        name: 'CI',
        scopes: ['results:write'],
      })
      .expect(201);
    const started = await t
      .http()
      .post(`/ingest/projects/${c.projectId}/runs`)
      .set('Authorization', `Bearer ${token.body.data.token}`)
      .send({ name: 'Playwright', branch: 'develop' })
      .expect(201);
    expect(started.body.data.id).toBe(s.lastRun.id);
    const run = await as(c.dev)
      .get(`/projects/${c.projectId}/runs/${s.lastRun.id}`)
      .expect(200);
    expect(run.body.data).toMatchObject({
      name: 'Nightly regression',
      trigger: 'schedule',
      status: 'running',
    });
  });

  it('starts the tests of chosen suites and folders, as they are at that time', async () => {
    const c = await setup();
    const base = `/projects/${c.projectId}`;
    const suite = async (name: string, parentId?: string) =>
      (await as(c.dev).post(`${base}/suites`, { name, parentId }).expect(201))
        .body.data.id as string;
    const test = async (title: string, suiteId: string, automated = true) => {
      const { body } = await as(c.dev)
        .post(`${base}/test-cases`, { title, suiteId, automated })
        .expect(201);
      return body.data.code as string;
    };
    const shop = await suite('Shop');
    const cart = await suite('Cart', shop);
    const login = await suite('Login');
    const inFolder = await test('Adds an item', cart);
    const elsewhere = await test('Signs in', login);
    const byHand = await test('Looks nice', cart, false);

    const pick = { ...NIGHTLY, suiteIds: [shop] };
    const post = (body: object) => as(c.dev).post(c.schedules, body);
    expect(code(await post({ ...pick, grep: '@smoke' }).expect(400))).toBe(
      'TEST_SCHEDULE_ONE_SELECTION',
    );
    for (const suiteIds of [['x'], [shop, shop], 'x'])
      expect(code(await post({ ...NIGHTLY, suiteIds }).expect(400))).toBe(
        'VALIDATION_FAILED',
      );
    const foreign = await t.db.execute<{ id: string }>(sql`
      with p as (insert into projects (workspace_id, key, name) values (${c.outsider.workspaceId}, 'OTH', 'Other') returning id)
      insert into suites (project_id, name) select id, 'Secret' from p returning id`);
    const refused = await post({
      ...NIGHTLY,
      suiteIds: [shop, foreign.rows[0].id],
    }).expect(400);
    expect(code(refused)).toBe('TEST_SCHEDULE_SUITE_NOT_FOUND');
    expect(JSON.stringify(refused.body)).not.toContain('Secret');

    const made = (await post(pick).expect(201)).body.data as { id: string };
    expect(made).toMatchObject({
      grep: null,
      suiteIds: [shop],
      suites: [{ id: shop, name: 'Shop' }],
    });
    const one = `${c.schedules}/${made.id}`;
    expect(
      code(await as(c.dev).patch(one, { grep: '@smoke' }).expect(400)),
    ).toBe('TEST_SCHEDULE_ONE_SELECTION');

    // a test written after the schedule runs too
    const later = await test('Removes an item', cart);
    await makeDue('schedules');
    await clock.tick();
    expect(github.dispatches).toHaveLength(1);
    const { grep, run_name } = github.dispatches[0].inputs!;
    expect(run_name).toBe(NIGHTLY.name);
    const runs = (name: string) => new RegExp(grep).test(`x @${name}`);
    expect([inFolder, later].every(runs)).toBe(true);
    expect([elsewhere, byHand].some(runs)).toBe(false);
    const [s] = (await as(c.dev).get(c.schedules)).body.data;
    const run = await as(c.dev).get(`${base}/runs/${s.lastRun.id}`);
    expect(run.body.data).toMatchObject({
      name: NIGHTLY.name,
      trigger: 'schedule',
      description: 'Suites: Shop',
    });

    // changing something else keeps the suites; a tag replaces them
    const kept = await as(c.dev).patch(one, { atTime: '02:00' }).expect(200);
    expect(kept.body.data.suiteIds).toEqual([shop]);
    const tag = await as(c.dev)
      .patch(one, { grep: '@smoke', suiteIds: [] })
      .expect(200);
    expect(tag.body.data).toMatchObject({ grep: '@smoke', suites: [] });
    await as(c.dev)
      .patch(one, { grep: null, suiteIds: [shop] })
      .expect(200);

    // the folder is gone: it must not turn into "run everything"
    github.dispatches.length = 0;
    await as(c.dev).delete(`${base}/suites/${shop}`);
    await as(c.dev).patch(one, { enabled: true }).expect(200);
    expect(code(await as(c.dev).post(`${one}/run`).expect(400))).toBe(
      'CI_SELECTION_EMPTY',
    );
    expect(github.dispatches).toHaveLength(0);
    const [gone] = (await as(c.dev).get(c.schedules)).body.data;
    expect(gone).toMatchObject({
      suiteIds: [shop],
      suites: [],
      lastError: 'This selection has no automated test cases.',
    });
  });

  it('runs a tag in the code and on test cases, and a pattern as it was written', async () => {
    const c = await setup();
    const base = c.schedules.replace('/test-schedules', '');
    const made = await as(c.dev)
      .post(`${base}/test-cases`, {
        title: 'Pays by card',
        automated: true,
        tags: ['smoke'],
      })
      .expect(201);
    const { id } = (
      await as(c.dev).post(c.schedules, { ...NIGHTLY, grep: '@Smoke' })
    ).body.data;
    const one = `${c.schedules}/${id}`;
    await as(c.dev).post(`${one}/run`).expect(200);
    const sent = () => new RegExp(github.dispatches.at(-1)!.inputs!.grep, 'i');
    expect(sent().test(`x @${made.body.data.code}`)).toBe(true);
    expect(sent().test('x @smoke')).toBe(true);
    expect(sent().test('x @smoke-later')).toBe(false);
    for (const grep of ['checkout', '@smoke|@cart']) {
      await as(c.dev).patch(one, { grep }).expect(200);
      await as(c.dev).post(`${one}/run`).expect(200);
      expect(github.dispatches.at(-1)!.inputs!.grep).toBe(grep);
    }
  });

  it('skips what is switched off, too late, archived, or no longer in the plan', async () => {
    const c = await setup();
    const { id } = (await as(c.dev).post(c.schedules, NIGHTLY)).body.data as {
      id: string;
    };
    const one = `${c.schedules}/${id}`;
    const tickDue = async (lateMs?: number) => {
      await makeDue('schedules', lateMs);
      await clock.tick();
      return github.dispatches.splice(0).length;
    };
    await as(c.dev).patch(one, { enabled: false });
    expect(await tickDue()).toBe(0);
    await as(c.dev).patch(one, { enabled: true });

    expect(await tickDue(3 * HOUR)).toBe(0); // the server slept through it
    expect(await tickDue(HOUR)).toBe(1);

    await t.db.execute(sql`update projects set archived_at = now()`);
    expect(await tickDue()).toBe(0);
    await t.db.execute(sql`update projects set archived_at = null`);
    await t.db.execute(sql`update workspaces set suspended_at = now()`);
    expect(await tickDue()).toBe(0);
    await t.db.execute(sql`update workspaces set suspended_at = null`);

    const limits = t.app.get(PlanLimitsService);
    limits.enabled = true;
    await t.db.execute(sql`update workspaces set plan = 'free'`);
    expect(await tickDue()).toBe(0);
    for (const [method, url, body] of [
      ['post', c.schedules, NIGHTLY],
      ['patch', one, { enabled: true }],
      ['post', `${one}/run`, undefined],
      ['put', c.report, { ...REPORT, recipients: [c.dev.userId] }],
      ['post', `${c.report}/send-test`, undefined],
    ] as const)
      expect(code(await as(c.dev)[method](url, body).expect(403))).toBe(
        'PLAN_FEATURE_REQUIRED',
      );
    // reading and cleaning up stay possible
    await as(c.dev).get(c.schedules).expect(200);
    await as(c.dev).get(c.report).expect(200);
    await as(c.dev).delete(one).expect(204);
  });

  it('keeps the reason and tells the admins when a run cannot start', async () => {
    const c = await setup();
    const { id } = (await as(c.dev).post(c.schedules, NIGHTLY)).body.data as {
      id: string;
    };
    github.fail = new Error('GitHub API error 422: Unexpected inputs');
    await makeDue('schedules');
    await clock.tick();
    const [s] = (await as(c.dev).get(c.schedules)).body.data;
    expect(s).toMatchObject({
      lastError: 'GitHub API error 422: Unexpected inputs',
      lastRun: null,
    });
    expect(Date.parse(s.nextRunAt)).toBeGreaterThan(Date.now());
    const inbox = await as(c.owner).get(`/workspaces/${c.ws}/inbox`);
    expect(inbox.body.data.items[0]).toMatchObject({
      title: 'A scheduled test run could not start',
      href: `/executions?project=${c.projectId}&schedules=1`,
    });

    github.fail = null;
    const now = await as(c.dev).post(`${c.schedules}/${id}/run`).expect(200);
    expect(now.body.data).toMatchObject({
      lastError: null,
      lastRun: { status: 'queued' },
    });
    expect(github.dispatches).toEqual([
      { ref: 'main', inputs: { run_name: NIGHTLY.name } },
    ]);
  });

  it('tells Slack when a schedule starts its tests, and when it cannot', async () => {
    const c = await setup();
    const base = `/projects/${c.projectId}`;
    const slackUrl = `/workspaces/${c.ws}/slack`;
    const { id } = (await as(c.dev).post(c.schedules, NIGHTLY)).body.data as {
      id: string;
    };
    const one = `${c.schedules}/${id}`;
    const onTime = async () => {
      slack.sent.length = 0;
      await makeDue('schedules');
      await clock.tick();
      return [...slack.sent];
    };
    expect(await onTime()).toEqual([]); // no Slack: the run starts all the same
    expect(github.dispatches).toHaveLength(1);

    await as(c.owner).put(slackUrl, { webhookUrl: HOOK }).expect(200);
    const [text, ...more] = await onTime();
    expect(more).toEqual([]);
    const [s] = (await as(c.dev).get(c.schedules)).body.data;
    expect(text.split('\n')).toEqual([
      ':large_blue_circle: *Scheduled run started* — Payments (PAY)',
      `#${s.lastRun.number} Nightly regression · staging · main`,
      "Running: the workflow's default tests",
      expect.stringMatching(
        `^<https?://.+/executions/${s.lastRun.id}\\?project=${c.projectId}\\|Open in Veriqa>$`,
      ),
    ]);

    // what it runs, and where
    await as(c.dev).patch(one, { grep: '@smoke', branch: 'develop' });
    const [tagged] = await onTime();
    expect(tagged).toContain(
      'staging · develop\nRunning: tests tagged @smoke\n',
    );
    const suite = await as(c.dev).post(`${base}/suites`, { name: 'Cart' });
    const suiteId = suite.body.data.id as string;
    for (const automated of [true, true, false])
      await as(c.dev)
        .post(`${base}/test-cases`, { title: 'Adds', suiteId, automated })
        .expect(201);
    await as(c.dev)
      .patch(one, { grep: null, suiteIds: [suiteId], branch: null })
      .expect(200);
    expect((await onTime())[0]).toContain('Running: Cart · 2 tests\n');

    // "Run now" has somebody watching
    slack.sent.length = 0;
    await as(c.dev).post(`${one}/run`).expect(200);
    expect(slack.sent).toEqual([]);

    // Slack down: the run has started and stays that way
    slack.fail = '500 oops';
    github.dispatches.length = 0;
    await onTime();
    slack.fail = null;
    expect(github.dispatches).toHaveLength(1);
    const [kept] = (await as(c.dev).get(c.schedules)).body.data;
    expect(kept).toMatchObject({
      lastError: null,
      lastRun: { status: 'queued' },
    });

    // switched off, only a run that cannot start is told
    await as(c.owner).patch(slackUrl, { notifyStarted: false }).expect(200);
    expect(await onTime()).toEqual([]);
    github.fail = new Error('GitHub API error 401: Bad <credentials>');
    const [failed, ...rest] = await onTime();
    expect(rest).toEqual([]);
    expect(failed.split('\n')).toEqual([
      ':red_circle: *Scheduled run could not start* — Payments (PAY)',
      'Nightly regression · main',
      'Reason: GitHub API error 401: Bad &lt;credentials&gt;',
      expect.stringMatching(
        `/executions\\?project=${c.projectId}&schedules=1\\|Open schedules>$`,
      ),
    ]);
    slack.sent.length = 0;
    await as(c.dev).post(`${one}/run`);
    expect(slack.sent).toEqual([]);
  });

  it('gives up on runs CI never answered, and on no others', async () => {
    const c = await setup();
    const { id } = (await as(c.dev).post(c.schedules, NIGHTLY)).body.data as {
      id: string;
    };
    const start = async () =>
      (await as(c.dev).post(`${c.schedules}/${id}/run`)).body.data.lastRun
        .id as string;
    const old = await start();
    const fresh = await start();
    const running = await start();
    await t.db.execute(
      sql`update test_runs set created_at = ${ago(3.1 * HOUR)} where id in (${old}, ${running})`,
    );
    await t.db.execute(
      sql`update test_runs set status = 'running' where id = ${running}`,
    );
    await clock.tick();
    const statuses = await t.db.execute<{ id: string; status: string }>(
      sql`select id, status from test_runs`,
    );
    expect(
      Object.fromEntries(statuses.rows.map((r) => [r.id, r.status])),
    ).toEqual({ [old]: 'cancelled', [fresh]: 'queued', [running]: 'running' });
    const preview = await as(c.dev).get(`${c.report}/preview`);
    const { problems } = preview.body.data as { problems: { kind: string }[] };
    expect(problems.map((p) => p.kind)).toEqual(
      expect.arrayContaining(['no_results', 'waiting', 'running']),
    );
  });

  // ── the report ──
  it('saves who gets the report, when, and refuses people who cannot open the project', async () => {
    const c = await setup();
    expect((await as(c.dev).get(c.report).expect(200)).body.data).toEqual({
      report: null,
      slackConnected: false,
      emailDelivers: false,
    });
    const save = (body: object) => as(c.dev).put(c.report, body);
    expect(code(await save(REPORT).expect(400))).toBe(
      'TEST_REPORT_NO_RECIPIENT',
    );
    expect(
      code(
        await save({
          ...REPORT,
          recipients: [c.dev.userId, c.outsider.userId],
        }).expect(400),
      ),
    ).toBe('TEST_REPORT_RECIPIENT_NOT_MEMBER');
    expect(code(await save({ ...REPORT, slack: true }).expect(404))).toBe(
      'SLACK_NOT_CONNECTED',
    );
    await save({ ...REPORT, recipients: ['nope'] }).expect(400);
    // switched off it may be empty
    await save({ ...REPORT, enabled: false }).expect(200);
    const saved = await save({
      ...REPORT,
      branch: ' main ',
      recipients: [c.dev.userId, c.viewer.userId],
    }).expect(200);
    expect(saved.body.data.report).toMatchObject({
      enabled: true,
      atTime: '08:00',
      days: [1, 2, 3, 4, 5],
      branch: 'main',
      recipients: [c.dev.userId, c.viewer.userId],
      slack: false,
      lastSentAt: null,
    });

    // somebody who left does not block saving: they are dropped
    await t.db.execute(
      sql`delete from workspace_members where user_id = ${c.viewer.userId} and workspace_id = ${c.ws}`,
    );
    const again = await save({
      ...REPORT,
      recipients: [c.dev.userId, c.viewer.userId],
    }).expect(200);
    expect(again.body.data.report.recipients).toEqual([c.dev.userId]);
  });

  it('tells new, still failing and fixed tests apart', async () => {
    const c = await setup();
    await run(c, 50, { old: 'failed', refund: 'failed', receipt: 'passed' });
    await run(c, 30, { old: 'failed', refund: 'failed', receipt: 'passed' });
    // the period: last 24 hours; only the newest result of a test counts
    await run(c, 10, { old: 'failed', refund: 'failed', login: 'failed' });
    await run(c, 5, {
      old: 'failed',
      refund: 'passed',
      receipt: 'failed',
      login: 'passed',
      slow: 'flaky',
    });
    // another browser fails too: one test, two browsers
    await run(c, 4, { receipt: 'failed' }, { browser: 'firefox' });
    // in quarantine: not a word about it
    await run(c, 3, { shaky: 'failed' }, { quarantined: ['shaky'] });
    const { data } = (await as(c.dev).get(`${c.report}/preview`).expect(200))
      .body;
    const titles = (l: { items: { title: string }[] }) =>
      l.items.map((i) => i.title);
    expect(titles(data.newFailures)).toEqual(['receipt']);
    expect(titles(data.stillFailing)).toEqual(['old']);
    expect(titles(data.fixed)).toEqual(['refund']);
    expect(data.newFailures.items[0]).toMatchObject({
      browsers: ['chromium', 'firefox'],
      filePath: 'tests/pay.spec.ts',
    });
    expect(data.totals).toEqual({
      tests: 5,
      passed: 2,
      failed: 2,
      flaky: 1,
      passRate: 40,
    });
    expect(data.runs.count).toBe(4);
  });

  it('reads one branch only when asked, and lists ten tests at most', async () => {
    const c = await setup();
    await run(
      c,
      2,
      Object.fromEntries(
        Array.from({ length: 13 }, (_, i) => [`t${i + 10}`, 'failed']),
      ),
      { branch: 'feature/x' },
    );
    await run(c, 1, { login: 'passed' });
    const preview = async () =>
      (await as(c.dev).get(`${c.report}/preview`)).body.data as {
        newFailures: { count: number; items: object[] };
      };
    const all = await preview();
    expect(all.newFailures.count).toBe(13);
    expect(all.newFailures.items).toHaveLength(10);
    await as(c.dev)
      .put(c.report, {
        ...REPORT,
        branch: 'main',
        recipients: [c.dev.userId],
      })
      .expect(200);
    expect(await preview()).toMatchObject({
      branch: 'main',
      totals: { tests: 1, passRate: 100 },
      newFailures: { count: 0, items: [] },
    });
  });

  it('emails each person in their language and posts to Slack, once', async () => {
    const c = await setup();
    await as(c.owner)
      .put(`/workspaces/${c.ws}/slack`, { webhookUrl: HOOK })
      .expect(200);
    slack.sent.length = 0;
    await t.db.execute(
      sql`update users set locale = 'vi' where id = ${c.dev.userId}`,
    );
    const runId = await run(c, 2, { 'pay <now>': 'failed', login: 'passed' });
    await as(c.owner)
      .put(c.report, {
        ...REPORT,
        recipients: [c.owner.userId, c.dev.userId],
        slack: true,
      })
      .expect(200);
    await clock.tick(); // not due
    expect(t.mailer.sent).toHaveLength(0);

    await makeDue('reports');
    await Promise.all([clock.tick(), clock.tick()]);
    await clock.tick();
    expect(t.mailer.sent.map((m) => m.to).sort()).toEqual([
      'minh@veriqa.test',
      'olivia@veriqa.test',
    ]);
    const en = t.mailer.last('olivia@veriqa.test')!;
    const vi = t.mailer.last('minh@veriqa.test')!;
    expect(en.subject).toBe('[PAY] 1 new failure');
    expect(vi.subject).toBe('[PAY] 1 lỗi mới');
    expect(en.text).toContain('New failures (1)');
    expect(vi.text).toContain('Lỗi mới (1)');
    expect(vi.html).toContain('<html lang="vi">');
    // names and errors are text, never markup
    expect(en.html).toContain('pay &lt;now&gt;');
    expect(en.html).not.toContain('<b>broken</b>');
    expect(en.html).toContain(`/executions/${runId}?project=${c.projectId}`);
    expect(slack.sent).toHaveLength(1);
    expect(slack.sent[0]).toContain('*[PAY] 1 new failure*');
    expect(slack.sent[0]).toContain('pay &lt;now&gt;');

    const after = (await as(c.owner).get(c.report)).body.data.report;
    expect(Date.now() - Date.parse(after.lastSentAt)).toBeLessThan(30_000);
    expect(Date.parse(after.nextSendAt)).toBeGreaterThan(Date.now());

    // the next report starts where this one ended: nothing ran since, so nobody is bothered
    t.mailer.sent.length = 0;
    await makeDue('reports');
    await clock.tick();
    expect(t.mailer.sent).toHaveLength(0);
    expect(slack.sent).toHaveLength(1);
  });

  it('still sends to the others when Slack is down or somebody left', async () => {
    const c = await setup();
    await as(c.owner)
      .put(`/workspaces/${c.ws}/slack`, { webhookUrl: HOOK })
      .expect(200);
    await run(c, 2, { login: 'passed' });
    await as(c.owner)
      .put(c.report, {
        ...REPORT,
        recipients: [c.owner.userId, c.dev.userId],
        slack: true,
      })
      .expect(200);
    await t.db.execute(
      sql`delete from workspace_members where user_id = ${c.dev.userId} and workspace_id = ${c.ws}`,
    );
    slack.fail = '500 oops';
    await makeDue('reports');
    await clock.tick();
    expect(t.mailer.sent.map((m) => [m.to, m.subject])).toEqual([
      ['olivia@veriqa.test', '[PAY] The only test passed'],
    ]);
  });

  it('can be kept for bad news, or sent when everything passed too', async () => {
    const c = await setup();
    const save = (more: object) =>
      as(c.dev).put(c.report, {
        ...REPORT,
        recipients: [c.dev.userId],
        ...more,
      });
    const due = async () => {
      t.mailer.sent.length = 0;
      await makeDue('reports');
      await clock.tick();
      return t.mailer.sent.map((m) => m.subject);
    };
    await save({ onlyFailures: 'yes' }).expect(400);
    // unless somebody asks, a report also says that all is well
    expect((await save({}).expect(200)).body.data.report.onlyFailures).toBe(
      false,
    );
    await run(c, 2, { login: 'passed' });
    expect(await due()).toEqual(['[PAY] The only test passed']);
    const { lastSentAt } = (await as(c.dev).get(c.report)).body.data.report;

    expect(
      (await save({ onlyFailures: true }).expect(200)).body.data.report
        .onlyFailures,
    ).toBe(true);
    await run(c, 0, { login: 'passed' });
    expect(await due()).toEqual([]);
    // not sent, and not said to be; the period it covered is over all the same
    const after = (await as(c.dev).get(c.report)).body.data.report;
    expect(after.lastSentAt).toBe(lastSentAt);
    const next = (await as(c.dev).get(`${c.report}/preview`)).body.data;
    expect(next.runs.count).toBe(0);

    await run(c, 0, { login: 'failed' });
    expect(await due()).toEqual(['[PAY] 1 new failure']);
    // no test failed, but the schedule did
    await as(c.dev).post(c.schedules, NIGHTLY).expect(201);
    github.fail = new Error('Bad credentials');
    await makeDue('schedules');
    expect(await due()).toEqual(['[PAY] The scheduled run brought no results']);
  });

  it('says when the nightly run did not start', async () => {
    const c = await setup();
    await as(c.dev).post(c.schedules, NIGHTLY).expect(201);
    await as(c.dev)
      .put(c.report, { ...REPORT, recipients: [c.dev.userId] })
      .expect(200);
    github.fail = new Error('Bad credentials');
    await makeDue('schedules');
    await makeDue('reports');
    await clock.tick();
    const mail = t.mailer.last('minh@veriqa.test')!;
    expect(mail.subject).toBe('[PAY] The scheduled run brought no results');
    expect(mail.text).toContain('Could not start: Bad credentials');
  });

  it('sends a try-out to the caller only and keeps the period open', async () => {
    const c = await setup();
    await run(c, 2, { login: 'failed' });
    const res = await as(c.dev).post(`${c.report}/send-test`).expect(200);
    expect(res.body.data).toEqual({ sentTo: 'minh@veriqa.test' });
    expect(t.mailer.sent.map((m) => m.to)).toEqual(['minh@veriqa.test']);
    await as(c.dev)
      .put(c.report, { ...REPORT, recipients: [c.owner.userId] })
      .expect(200);
    await as(c.dev).post(`${c.report}/send-test`).expect(200);
    expect(
      (await as(c.dev).get(c.report)).body.data.report.lastSentAt,
    ).toBeNull();
  });
});

describe('The words of the test report', () => {
  const none = { count: 0, items: [] };
  const report = (over: Partial<Report> = {}): Report => ({
    project: { id: 'p1', key: 'PAY', name: 'Payments' },
    from: '2026-12-24T00:00:00Z',
    to: '2026-12-25T00:00:00Z',
    timezone: 'Asia/Ho_Chi_Minh',
    branch: null,
    totals: { tests: 6, passed: 4, failed: 1, flaky: 0, passRate: 80 },
    newFailures: none,
    stillFailing: none,
    fixed: none,
    problems: [],
    runs: none,
    ...over,
  });
  const failing = (filePath: string | null, error: string | null) =>
    reportText(
      report({
        newFailures: {
          count: 1,
          items: [
            {
              key: 'k',
              code: null,
              title: 'pay',
              suiteName: 'Checkout',
              filePath,
              browsers: ['chromium'],
              error,
              runId: 'r1',
            } as Report['newFailures']['items'][number],
          ],
        },
      }),
      'en',
      'https://app.test',
    ).sections[0].items[0];

  it.each([
    [
      'GitHub machine',
      '/home/runner/work/shop/shop/tests/pay.spec.ts',
      'tests/pay.spec.ts · chromium',
    ],
    [
      "somebody's laptop",
      'C:\\Users\\me\\shop\\tests\\e2e\\pay.spec.ts',
      'tests/e2e/pay.spec.ts · chromium',
    ],
    ['in the repository', 'tests/pay.spec.ts', 'tests/pay.spec.ts · chromium'],
    ['no file', null, 'Checkout · chromium'],
  ])('shows a short path: %s', (_name, path, meta) => {
    expect(failing(path, null).meta).toBe(meta);
  });

  it('shows the lines of an error that matter, without colour codes', () => {
    const e = '\u001b[2mexpect(\u001b[22mlocator).toHaveText()\u001b[2m failed';
    expect(
      failing(
        null,
        `Error: ${e}\n\nLocator:  getByRole('alert')\nExpected: "Paid"\nReceived: "Pending"\nTimeout: 5000ms\n    at pay.spec.ts:4`,
      ).error,
    ).toEqual([
      'expect(locator).toHaveText() failed',
      'Expected: "Paid"',
      'Received: "Pending"',
    ]);
    expect(failing(null, null).error).toEqual([]);
    expect(failing(null, 'Error:').error).toEqual(['Error:']);
  });

  it('gives a run one number, and says how it went', () => {
    const run = (name: string, failed: number) => ({
      id: 'r1',
      number: 20,
      name,
      passed: 5 - failed,
      failed,
      total: 5,
      finishedAt: '2026-12-25T00:30:00Z',
    });
    const text = reportText(
      report({
        runs: {
          count: 3,
          items: [
            run('Playwright Run #22', 2),
            run('Nightly', 0),
            run('#7', 0),
          ],
        } as Report['runs'],
      }),
      'vi',
      'https://app.test',
    );
    expect(text.sections[0].items).toMatchObject([
      {
        title: 'Playwright Run #20',
        meta: '25/12 07:30 · 3/5 pass',
        side: { text: '2 lỗi', tone: 'bad' },
      },
      { title: 'Nightly #20', side: { text: '5/5 pass', tone: 'good' } },
      { title: '#7 #20' },
    ]);
    expect(text.period).toBe('24/12 07:00 → 25/12 07:00 · mọi nhánh');
    // skipped tests keep their share of the bar
    expect(text.bar.map((p) => p.value)).toEqual([4, 0, 1, 1]);
  });

  it.each([
    ['failures', {}, 'bad'],
    [
      'a scheduled run without results',
      {
        totals: { tests: 0, passed: 0, failed: 0, flaky: 0, passRate: null },
        problems: [
          { name: 'Nightly', kind: 'no_results', at: '2026-12-24T18:00:00Z' },
        ],
      },
      'warn',
    ],
    [
      'only passes',
      { totals: { tests: 2, passed: 2, failed: 0, flaky: 0, passRate: 100 } },
      'good',
    ],
    [
      'nothing',
      { totals: { tests: 0, passed: 0, failed: 0, flaky: 0, passRate: null } },
      'plain',
    ],
  ])('has the colour of what happened: %s', (_name, over, tone) => {
    const text = reportText(
      report(over as Partial<Report>),
      'en',
      'https://app.test',
    );
    expect(text.tone).toBe(tone);
    const mail = MailTemplates.testReport({
      to: 'a@veriqa.test',
      lang: 'en',
      text,
      url: 'https://app.test/executions',
      appUrl: 'https://app.test',
    });
    expect(mail.html).toContain('cid:veriqa-logo');
    expect(mail.html).not.toMatch(/undefined|NaN|null/);
    expect(mail.text).not.toMatch(/undefined|NaN|null/);
  });
});
