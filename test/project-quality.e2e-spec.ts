import { sql } from 'drizzle-orm';
import { createTestApp } from './test-app';

jest.setTimeout(120_000);

type SuiteRow = {
  kind: string;
  suiteId: string | null;
  name: string;
  parents: string[];
  testCases: number;
  automated: number;
  automationRate: number | null;
  executed: number;
  passed: number;
  failed: number;
  flaky: number;
  blocked: number;
  passRate: number | null;
};
type Failing = {
  testCaseId: string | null;
  code: string | null;
  title: string;
  filePath: string | null;
  failures: number;
  executed: number;
  failRate: number;
  lastFailedAt: string;
};
type Quality = { days: number; suites: SuiteRow[]; topFailing: Failing[] };

describe('Project quality (e2e)', () => {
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

  const setup = async () => {
    const owner = await t.signUp('Owner', 'owner@veriqa.test');
    const get = (url: string) => t.http().get(url).set('Cookie', owner.cookie);
    const post = async (url: string, body: object) =>
      (
        await t
          .http()
          .post(url)
          .set('Cookie', owner.cookie)
          .send(body)
          .expect(201)
      ).body.data as { id: string };
    const project = (key: string) =>
      post(`/workspaces/${owner.workspaceId}/projects`, { key, name: key });
    const pid = (await project('PAY')).id;
    let n = 0;
    /** A run that started `daysAgo`, with results [test case id, status, title?, file?]. */
    const run = async (
      projectId: string,
      daysAgo: number,
      results: [string | null, string, string?, string?][],
    ) => {
      const [{ id }] = (
        await t.db.execute<{ id: string }>(sql`
          insert into test_runs (project_id, number, name, kind, status, trigger, environment, created_at)
          values (${projectId}, ${++n}, 'Run', 'automated', 'failed', 'ci', 'staging', now() - make_interval(days => ${daysAgo}::int))
          returning id`)
      ).rows;
      for (const [caseId, status, title, file] of results)
        await t.db.execute(sql`
          insert into test_results (run_id, project_id, test_case_id, title, status, file_path)
          values (${id}, ${projectId}, ${caseId}, ${title ?? 'old title'}, ${status}, ${file ?? null})`);
    };
    return { owner, get, post, project, pid, run };
  };

  it('is empty for a project without test cases and results', async () => {
    const { get, pid } = await setup();
    const res = await get(`/projects/${pid}/quality`).expect(200);
    expect(res.body.data).toEqual({
      days: 30,
      setup: { executed: 0, passed: 0, failed: 0, flaky: 0, blocked: 0 },
      suites: [],
      topFailing: [],
    });
    for (const kind of ['setup', 'no_test_case'])
      expect(
        (await get(`/projects/${pid}/quality/loose-tests?kind=${kind}`)).body
          .data,
      ).toEqual({ total: 0, tests: [] });
  });

  it('leaves setup steps out of every rate, and lists them apart', async () => {
    const { owner, get, post, pid, run } = await setup();
    const own = await post(`/projects/${pid}/test-cases`, { title: 'Sign-in' });
    const gone = await post(`/projects/${pid}/test-cases`, { title: 'Gone' });
    await t.db.execute(
      sql`update test_cases set deleted_at = now() where id = ${gone.id}`,
    );
    await run(pid, 2, [
      [null, 'passed', 'sign in', 'tests/auth.setup.ts'],
      [null, 'failed', 'sign in', 'D:\\demo\\tests\\auth.setup.ts'],
      [null, 'flaky', 'clean up', 'tests/db.teardown.mjs'],
      [null, 'skipped', 'admin', 'tests/admin.setup.js'],
      [own.id, 'passed', 'has a case', 'tests/own.setup.ts'],
      [null, 'passed', 'home', 'tests/home.spec.ts'],
      [null, 'passed', 'setup', 'tests/setup.ts'], // only the name of the file says it is a step
      [null, 'passed', 'setup page', 'tests/a.setup.spec.ts'],
      [null, 'passed', 'no file'],
      [gone.id, 'failed', 'Gone', 'tests/gone.spec.ts'],
    ]);
    await run(pid, 1, [[null, 'failed', 'home', 'tests/home.spec.ts']]);
    await run(pid, 0, [[null, 'passed', 'sign in', 'tests/auth.setup.ts']]);
    await t.db.execute(sql`
      update test_runs r set
        passed = (select count(*) from test_results x where x.run_id = r.id and x.status = 'passed'),
        failed = (select count(*) from test_results x where x.run_id = r.id and x.status = 'failed'),
        flaky = (select count(*) from test_results x where x.run_id = r.id and x.status = 'flaky'),
        skipped = (select count(*) from test_results x where x.run_id = r.id and x.status = 'skipped')`);

    const q = (await get(`/projects/${pid}/quality`).expect(200)).body
      .data as Quality & { setup: object };
    expect(q.setup).toEqual({
      executed: 4,
      passed: 2,
      failed: 1,
      flaky: 1,
      blocked: 0,
    });
    expect(q.suites.find((s) => s.kind === 'no_test_case')).toMatchObject({
      executed: 6,
      passed: 4,
      failed: 2,
    });
    expect(q.suites.find((s) => s.kind === 'no_suite')).toMatchObject({
      executed: 1,
      passed: 1,
    });
    expect(q.topFailing.map((f) => f.title).sort()).toEqual(['Gone', 'home']);

    // 5 passed and 2 failed tests are left
    const overview = (
      await get(
        `/workspaces/${owner.workspaceId}/analytics/overview?projectId=${pid}`,
      ).expect(200)
    ).body.data as {
      summary: { passRate: number; flakyRate: number; totalRuns: number };
      distribution: object;
      byKind: { automated: object };
      trends: { passed: number; failed: number }[];
      dailyByKind: { automated: { passed: number } }[];
      projects: { passRate: number }[];
      topFlaky: unknown[];
    };
    expect(overview.summary).toMatchObject({
      passRate: 71.4,
      flakyRate: 0,
      totalRuns: 3,
    });
    expect(overview.distribution).toMatchObject({
      passed: 5,
      failed: 2,
      flaky: 0,
      skipped: 0,
      executedTotal: 7,
    });
    expect(overview.byKind.automated).toMatchObject({ passed: 5, failed: 2 });
    const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);
    expect(sum(overview.trends.map((d) => d.passed))).toBe(5);
    expect(sum(overview.dailyByKind.map((d) => d.automated.passed))).toBe(5);
    expect(overview.projects[0].passRate).toBe(71.4);
    expect(overview.topFlaky).toEqual([]);

    // the Projects card says the same; a run of nothing but setup is no point of its line
    const card = (await get(`/projects/${pid}`).expect(200)).body.data as {
      passRate: number;
      passTrend: number[];
    };
    expect([card.passRate, card.passTrend]).toEqual([71, [83, 0]]);

    const list = async (query: string) =>
      (await get(`/projects/${pid}/quality/loose-tests${query}`).expect(200))
        .body.data as {
        total: number;
        tests: Record<string, unknown>[];
      };
    const steps = await list('?kind=setup');
    expect(steps.total).toBe(2);
    expect(steps.tests[0]).toEqual({
      title: 'sign in',
      filePath: 'tests/auth.setup.ts',
      executed: 3,
      passed: 2,
      failed: 1,
      caseDeleted: false,
      lastStatus: 'passed',
      lastRunId: expect.any(String) as string,
      lastRunNumber: 3,
    });
    const loose = await list('');
    expect(loose.total).toBe(5);
    expect(loose.tests.slice(0, 2)).toEqual([
      expect.objectContaining({
        title: 'home',
        executed: 2,
        lastStatus: 'failed',
        lastRunNumber: 2,
      }),
      expect.objectContaining({ title: 'Gone', caseDeleted: true }),
    ]);
    expect((await list('?days=1&kind=setup')).tests).toHaveLength(1);
  });

  it('gives every suite its test cases, automation and pass rate in the window', async () => {
    const { get, post, project, pid, run } = await setup();
    const shop = await post(`/projects/${pid}/suites`, {
      name: 'Shop',
      kind: 'folder',
    });
    const checkout = await post(`/projects/${pid}/suites`, {
      name: 'Checkout',
      parentId: shop.id,
    });
    const newCase = (title: string, suiteId?: string, automated = false) =>
      post(`/projects/${pid}/test-cases`, { title, suiteId, automated });
    const card = await newCase('Pay by card', checkout.id, true);
    const qr = await newCase('Pay by QR', checkout.id);
    const loose = await newCase('Profile');
    const gone = await newCase('Deleted', checkout.id, true);
    await t.db.execute(
      sql`update test_cases set deleted_at = now() where id = ${gone.id}`,
    );

    await run(pid, 1, [
      [card.id, 'passed'],
      [qr.id, 'failed'],
      [qr.id, 'blocked'],
      [card.id, 'flaky'],
      [card.id, 'skipped'], // not executed
      [qr.id, 'not_run'], // not executed
      [gone.id, 'failed', 'Deleted'],
      [null, 'passed', 'home page', 'home.spec.ts'],
    ]);
    await run(pid, 20, [[card.id, 'passed']]); // outside 7 days
    const other = (await project('OTH')).id;
    await run(other, 1, [[null, 'failed', 'other project']]);

    const week = (await get(`/projects/${pid}/quality?days=7`).expect(200)).body
      .data as Quality;
    expect(week.days).toBe(7);
    expect(week.suites).toHaveLength(3);
    expect(week.suites.find((s) => s.kind === 'suite')).toEqual({
      kind: 'suite',
      suiteId: checkout.id,
      name: 'Checkout',
      parents: ['Shop'],
      testCases: 2,
      automated: 1,
      automationRate: 50,
      executed: 4,
      passed: 1,
      failed: 1,
      flaky: 1,
      blocked: 1,
      passRate: 25,
    });
    expect(week.suites.find((s) => s.kind === 'no_suite')).toMatchObject({
      suiteId: null,
      testCases: 1,
      automationRate: 0,
      executed: 0,
      passRate: null,
    });
    // results without a live test case are listed apart
    expect(week.suites.find((s) => s.kind === 'no_test_case')).toMatchObject({
      testCases: 0,
      automationRate: null,
      executed: 2,
      passed: 1,
      failed: 1,
      passRate: 50,
    });

    const month = (await get(`/projects/${pid}/quality`).expect(200)).body
      .data as Quality;
    expect(month.suites.find((s) => s.kind === 'suite')).toMatchObject({
      executed: 5,
      passed: 2,
      passRate: 40,
    });
    expect(loose.id).toBeTruthy();
  });

  it('lists the tests that failed most, with or without a test case', async () => {
    const { get, post, pid, run } = await setup();
    const card = await post(`/projects/${pid}/test-cases`, {
      title: 'Pay by card',
    });
    await run(pid, 1, [
      [card.id, 'failed', 'first title'],
      [card.id, 'failed', 'second title'],
      [card.id, 'passed'],
      [null, 'failed', 'logs in', 'a.spec.ts'],
      [null, 'failed', 'logs in', 'b.spec.ts'],
      [null, 'failed', 'logs in', 'b.spec.ts'],
      [null, 'failed', 'logs in', 'b.spec.ts'],
      [null, 'passed', 'always green', 'a.spec.ts'],
    ]);
    await run(pid, 10, [[card.id, 'failed']]);

    const { topFailing } = (
      await get(`/projects/${pid}/quality?days=7`).expect(200)
    ).body.data as Quality;
    expect(
      topFailing.map((f) => [f.title, f.filePath, f.failures, f.executed]),
    ).toEqual([
      ['logs in', 'b.spec.ts', 3, 3],
      ['Pay by card', null, 2, 3],
      ['logs in', 'a.spec.ts', 1, 1],
    ]);
    expect(topFailing[1]).toMatchObject({
      testCaseId: card.id,
      failRate: 66.7,
    });
    expect(topFailing[1].code).toMatch(/^PAY\d+$/);
    expect(topFailing[0]).toMatchObject({ testCaseId: null, code: null });
    expect(topFailing[0].lastFailedAt).toMatch(/^\d{4}-\d\d-\d\dT.*Z$/);

    // at most five
    await run(
      pid,
      1,
      ['1', '2', '3', '4', '5', '6'].map((x) => [null, 'failed', x]),
    );
    const more = (await get(`/projects/${pid}/quality?days=7`)).body
      .data as Quality;
    expect(more.topFailing).toHaveLength(5);
  });

  it('counts a test once, wherever it ran', async () => {
    const { get, pid, run } = await setup();
    const rel = 'tests/e2e/auth/login.spec.ts';
    await run(pid, 1, [
      [null, 'failed', 'okta', `/home/runner/work/demo/demo/${rel}`],
      [null, 'failed', 'okta', `D:\\Work\\Demo\\${rel.replaceAll('/', '\\')}`],
      [null, 'passed', 'okta', `/Users/lan/demo/${rel}`],
      [null, 'failed', 'okta', rel],
      // two packages of one repository stay apart
      [
        null,
        'failed',
        'home',
        '/home/runner/work/demo/demo/web/tests/home.spec.ts',
      ],
      [
        null,
        'failed',
        'home',
        '/home/runner/work/demo/demo/shop/tests/home.spec.ts',
      ],
      [null, 'failed', 'odd', '/opt/checks/odd.spec.ts'], // no usual folder: kept as it is
      [null, 'failed', 'no file'],
    ]);
    const { topFailing } = (await get(`/projects/${pid}/quality`).expect(200))
      .body.data as Quality;
    expect(topFailing[0]).toMatchObject({
      title: 'okta',
      filePath: rel,
      failures: 3,
      executed: 4,
      failRate: 75,
    });
    expect(
      topFailing
        .slice(1)
        .map((f) => f.filePath ?? '-')
        .sort(),
    ).toEqual([
      '-',
      '/opt/checks/odd.spec.ts',
      'shop/tests/home.spec.ts',
      'web/tests/home.spec.ts',
    ]);
  });

  it('refuses a window outside 1–90 days, strangers and signed-out callers', async () => {
    const { get, pid } = await setup();
    for (const days of ['0', '91', 'x', '1.5']) {
      const res = await get(`/projects/${pid}/quality?days=${days}`);
      expect([days, res.status]).toEqual([days, 400]);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    }
    for (const days of [1, 90])
      await get(`/projects/${pid}/quality?days=${days}`).expect(200);
    await get(`/projects/${pid}/quality?projectId=${pid}`).expect(400);
    const list = `/projects/${pid}/quality/loose-tests`;
    for (const q of ['days=0', 'days=91', 'kind=suite', 'x=1'])
      await get(`${list}?${q}`).expect(400);

    const stranger = await t.signUp('Sam', 'sam@veriqa.test');
    const res = await t
      .http()
      .get(`/projects/${pid}/quality`)
      .set('Cookie', stranger.cookie)
      .expect(404);
    expect(res.body.error.code).toBe('PROJECT_NOT_FOUND');
    await t.http().get(`/projects/${pid}/quality`).expect(401);
    await t.http().get(list).set('Cookie', stranger.cookie).expect(404);
    await t.http().get(list).expect(401);
  });
});
