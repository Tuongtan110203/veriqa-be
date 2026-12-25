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
    expect(res.body.data).toEqual({ days: 30, suites: [], topFailing: [] });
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

    const stranger = await t.signUp('Sam', 'sam@veriqa.test');
    const res = await t
      .http()
      .get(`/projects/${pid}/quality`)
      .set('Cookie', stranger.cookie)
      .expect(404);
    expect(res.body.error.code).toBe('PROJECT_NOT_FOUND');
    await t.http().get(`/projects/${pid}/quality`).expect(401);
  });
});
