import { sql } from 'drizzle-orm';
import {
  caseCodeIn,
  JunitError,
  parseJunit,
} from '../src/modules/executions/junit';
import { SlackClient } from '../src/modules/integrations/slack-client';
import { createTestApp, type ErrorBody } from './test-app';

jest.setTimeout(60_000);

const read = (xml: string | Buffer, key = 'PAY') =>
  parseJunit(typeof xml === 'string' ? Buffer.from(xml) : xml, key);
const one = (inside: string, attributes = 'name="t" classname="c"') =>
  read(
    `<testsuite name="s"><testcase ${attributes}>${inside}</testcase></testsuite>`,
  ).tests[0];

/** What each tool really writes (shortened). */
const MOCHA = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="Mocha Tests" time="0.004" tests="2" failures="1">
  <testsuite name="Root Suite" tests="0" time="0.000"></testsuite>
  <testsuite name="Login form" file="cypress/e2e/login.cy.js" time="0.003">
    <testcase name="Login form signs in @PAY-12" time="1.5" classname="signs in @PAY-12"></testcase>
    <testcase name="Login form refuses a wrong password" time="0.25" classname="refuses a wrong password">
      <failure message="Expected values to be strictly equal:
+ &apos;Welcome&apos;
" type="AssertionError"><![CDATA[AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
+ 'Welcome'

    at process.processImmediate (node:internal/timers:504:21)]]></failure>
    </testcase>
  </testsuite>
</testsuites>`;
const JEST = `<testsuites name="jest tests" time="0.575"><testsuite name="Cart" time="0.345">
  <testcase classname="Cart shows the total" name="Cart shows the total" time="0.003"><failure>Error: expect(received).toBe(expected)

Expected: 2
Received: 1
    at Object.toBe (/home/runner/work/shop/shop/x.test.js:1:94)</failure></testcase>
  <testcase classname="Cart ships" name="Cart ships" time="0"><skipped/></testcase>
</testsuite></testsuites>`;
const PYTEST = `<?xml version="1.0" encoding="utf-8"?><testsuites><testsuite name="pytest" errors="1" time="2.5" hostname="runner-1">
  <testcase classname="tests.test_pay.TestQr" name="test_scan[vnd]" file="tests/test_pay.py" line="12" time="0.5"><properties><property name="test_key" value="PAY-7"/></properties></testcase>
  <testcase classname="tests.test_pay" name="test_refund" time="1"><failure message="AssertionError: assert 1 == 2&#10; +  where 1 = refund()">def test_refund():
&gt;       assert refund() == 2
E       AssertionError: assert 1 == 2</failure></testcase>
  <testcase classname="tests.test_pay" name="test_setup" time="0"><error message="failed on setup">boom</error></testcase>
</testsuite></testsuites>`;
const SUREFIRE = `<testsuite xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" name="com.acme.LoginTest" time="1,234.5" tests="3">
  <properties><property name="java.version" value="21"/></properties>
  <testcase name="signsIn" classname="com.acme.LoginTest" time="1,200.5"/>
  <testcase name="locks" classname="com.acme.LoginTest" time="0.2">
    <failure message="expected [true] but found [false]" type="java.lang.AssertionError"><![CDATA[java.lang.AssertionError: expected [true] but found [false]
	at org.testng.Assert.fail(Assert.java:110)]]></failure>
    <rerunFailure message="again" type="java.lang.AssertionError"><stackTrace>x</stackTrace><system-out>out</system-out></rerunFailure>
    <system-out><![CDATA[first line]]></system-out><system-err>second line</system-err>
  </testcase>
  <testcase name="slow" classname="com.acme.LoginTest" time="0.2">
    <flakyFailure message="timed out" type="java.util.concurrent.TimeoutException"><stackTrace><![CDATA[at a.B(C.java:1)]]></stackTrace></flakyFailure>
  </testcase>
</testsuite>`;
const PLAYWRIGHT = `<testsuites id="" name="" time="1.9"><testsuite name="auth/login.spec.ts" hostname="chromium" time="0.03">
  <testcase name="Login › refuses" classname="auth/login.spec.ts" time="0.016"><system-out><![CDATA[hello

[[ATTACHMENT|test-results\\a\\error-context.md]]
]]></system-out><failure message="expect(received).toBe(expected)" type="expect.toBe"><![CDATA[  [chromium] › auth/login.spec.ts:2:59 › Login › refuses ────

    Error: expect(received).toBe(expected)

    Expected: 2
    Received: 1

      1 | import { test, expect } from '@playwright/test';
    > 2 | test('refuses')
        at /x/login.spec.ts:2:116]]></failure></testcase></testsuite></testsuites>`;

describe('JUnit XML: reading what test tools write', () => {
  it('Cypress / Mocha: the class repeats the title, attributes lose their line breaks', () => {
    const r = read(MOCHA);
    expect(r.name).toBeNull();
    expect(r.durationMs).toBe(4);
    expect(r.tests).toEqual([
      {
        title: 'Login form signs in @PAY-12',
        status: 'passed',
        suiteName: 'Login form',
        filePath: 'cypress/e2e/login.cy.js',
        caseCode: 'PAY12',
        durationMs: 1500,
        retries: 0,
      },
      expect.objectContaining({
        title: 'Login form refuses a wrong password',
        status: 'failed',
        durationMs: 250,
        errorMessage:
          "AssertionError: Expected values to be strictly equal:\n+ 'Welcome'",
        stackTrace: expect.stringContaining('at process.processImmediate'),
      }),
    ]);
  });

  it('Jest: the message is only in the text', () => {
    const [failed, skipped] = read(JEST).tests;
    expect(failed.errorMessage).toBe(
      'Error: expect(received).toBe(expected)\n\nExpected: 2\nReceived: 1',
    );
    expect(failed.suiteName).toBe('Cart');
    expect(skipped.status).toBe('skipped');
  });

  it('pytest: classes tell more than the suite, codes come from a property', () => {
    const [scan, refund, setup] = read(PYTEST).tests;
    expect(scan).toMatchObject({
      title: 'test_scan[vnd]',
      suiteName: 'tests.test_pay.TestQr',
      filePath: 'tests/test_pay.py',
      line: 12,
      caseCode: 'PAY7',
    });
    expect(scan.browser).toBeUndefined();
    expect(refund.errorMessage).toBe(
      'AssertionError: assert 1 == 2\n +  where 1 = refund()',
    );
    expect(setup).toMatchObject({
      status: 'failed',
      errorMessage: 'failed on setup',
    });
  });

  it('Maven Surefire: reruns, flaky tests, thousands separators', () => {
    const r = read(SUREFIRE);
    expect(r.durationMs).toBe(1_234_500);
    const [signsIn, locks, slow] = r.tests;
    expect(signsIn).toMatchObject({ status: 'passed', durationMs: 1_200_500 });
    expect(locks).toMatchObject({
      status: 'failed',
      retries: 1,
      errorMessage:
        'java.lang.AssertionError: expected [true] but found [false]',
      stdout: 'first line\nsecond line',
    });
    expect(slow).toMatchObject({
      status: 'flaky',
      retries: 1,
      errorMessage: 'java.util.concurrent.TimeoutException: timed out',
    });
  });

  it('Playwright: the browser is the host name, files are not output', () => {
    expect(read(PLAYWRIGHT).tests[0]).toMatchObject({
      browser: 'chromium',
      filePath: 'auth/login.spec.ts',
      stdout: 'hello',
      errorMessage:
        'expect(received).toBe(expected)\n\n    Expected: 2\n    Received: 1',
    });
  });

  it('nested suites (PHPUnit), tests that did not run (googletest), files on a CI machine', () => {
    const [t] = read(
      `<testsuites><testsuite name="All" file="/home/runner/work/shop/shop/tests"><testsuite name="App\\PayTest" file="/home/runner/work/shop/shop/tests/PayTest.php"><testcase name="testPays" class="App\\PayTest" line="9"/></testsuite></testsuite></testsuites>`,
    ).tests;
    expect(t).toMatchObject({
      suiteName: 'App\\PayTest',
      filePath: 'tests/PayTest.php',
      line: 9,
    });
    expect(one('', 'name="t" classname="c" status="notrun"').status).toBe(
      'skipped',
    );
    expect(one('', 'name="t" classname="c" status="run"').status).toBe(
      'passed',
    );
  });

  it('copes with missing and strange values', () => {
    expect(one('', 'time="abc"')).toMatchObject({
      title: 'Unnamed test',
      durationMs: 0,
    });
    expect(one('', 'classname="only.Class" time="-5"')).toMatchObject({
      title: 'only.Class',
      durationMs: 0,
    });
    expect(one('<failure/>').errorMessage).toBe(
      'The test failed without a message.',
    );
    expect(one('', `name="${'x'.repeat(900)}"`).title).toHaveLength(500);
    // terminal colours and an entity of HTML
    expect(
      one(
        '<failure message="\u001b[31mred\u001b[39m \u0007bell">a&nbsp;b</failure>',
      ).errorMessage,
    ).toBe('red bell');
    expect(
      one(`<failure message="m">${'s'.repeat(70_000)}</failure>`).stackTrace,
    ).toHaveLength(50_000);
  });

  it('reads the encoding the file says it has', () => {
    const vi =
      '<testsuite name="Đăng nhập"><testcase name="Mật khẩu"/></testsuite>';
    const bom = Buffer.from([0xff, 0xfe]);
    expect(
      read(Buffer.concat([bom, Buffer.from(vi, 'utf16le')])).tests[0],
    ).toMatchObject({
      title: 'Mật khẩu',
      suiteName: 'Đăng nhập',
    });
    expect(read(`\ufeff${vi}`).tests[0].title).toBe('Mật khẩu');
    const latin = Buffer.from(
      '<?xml version="1.0" encoding="ISO-8859-1"?><testsuite><testcase name="caf\u00e9"/></testsuite>',
      'latin1',
    );
    expect(read(latin).tests[0].title).toBe('café');
  });

  it('refuses what is not a report, and does not expand entities', () => {
    for (const bad of [
      '',
      'hello',
      '{"a":1}',
      '<html><body/></html>',
      '<testsuites><testsuite name="cut"><testcase name="a"/>',
      '<testsuite><testcase name="a"></testsuite>',
    ])
      expect(() => read(bad)).toThrow(JunitError);
    expect(read('<testsuites/>').tests).toEqual([]);
    const bomb = `<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;"><!ENTITY f SYSTEM "file:///etc/passwd">]><testsuite><testcase name="t"><failure message="m">&b;&f;</failure></testcase></testsuite>`;
    expect(read(bomb).tests[0].stackTrace).toBe('&b;&f;');
  });

  it('finds the code of a test case only as Veriqa writes it', () => {
    const found = ['@PAY-12', 'pays [PAY12]', 'test_PAY_12_login', 'PAY-012 x'];
    expect(found.map((s) => caseCodeIn(s, 'PAY'))).toEqual(
      found.map(() => 'PAY12'),
    );
    for (const s of ['pay_12', 'REPAY-12', 'PAY-12a', 'PAY', 'WEB-12'])
      expect(caseCodeIn(s, 'PAY')).toBeNull();
  });
});

describe('JUnit XML upload (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  const slack: string[] = [];

  beforeAll(async () => {
    t = await createTestApp((b) =>
      b.overrideProvider(SlackClient).useValue({
        post: (_: string, text: string) => {
          slack.push(text);
          return Promise.resolve();
        },
      }),
    );
  });
  afterAll(() => t.app.close());
  beforeEach(async () => {
    await t.reset();
    slack.length = 0;
  });

  async function setup() {
    const owner = await t.signUp('Owner', 'owner@veriqa.test');
    const project = async (key: string) =>
      (
        await t
          .http()
          .post(`/workspaces/${owner.workspaceId}/projects`)
          .set('Cookie', owner.cookie)
          .send({ key, name: key })
          .expect(201)
      ).body.data.id as string;
    const projectId = await project('PAY');
    const token = async (scopes: string[]) =>
      `Bearer ${
        (
          await t
            .http()
            .post(`/workspaces/${owner.workspaceId}/api-tokens`)
            .set('Cookie', owner.cookie)
            .send({ name: 'CI', projectId, scopes })
            .expect(201)
        ).body.data.token as string
      }`;
    return {
      owner,
      projectId,
      project,
      token,
      ci: await token(['results:write']),
    };
  }
  type Ctx = Awaited<ReturnType<typeof setup>>;
  type Saved = {
    run: {
      id: string;
      name: string;
      status: string;
      trigger: string;
      total: number;
      passed: number;
      failed: number;
      flaky: number;
      skipped: number;
      branch: string | null;
      ciProvider: string;
      durationMs: number;
      browsers: string[];
    };
    tests: number;
    linkedToCases: number;
    url: string;
  };
  const send = (
    c: Ctx,
    files: Record<string, string | Buffer>,
    fields: Record<string, string> = {},
    auth = c.ci,
    projectId = c.projectId,
  ) => {
    const req = t
      .http()
      .post(`/ingest/projects/${projectId}/junit`)
      .set('Authorization', auth);
    for (const [k, v] of Object.entries(fields)) void req.field(k, v);
    for (const [name, xml] of Object.entries(files))
      void req.attach('file', Buffer.from(xml as string), name);
    return req;
  };
  const upload = (
    c: Ctx,
    files: Record<string, string>,
    cookie = c.owner.cookie,
    projectId = c.projectId,
  ) => {
    const req = t
      .http()
      .post(`/projects/${projectId}/runs/import-junit`)
      .set('Cookie', cookie);
    for (const [name, xml] of Object.entries(files))
      void req.attach('file', Buffer.from(xml), name);
    return req;
  };
  const code = (body: unknown) => (body as ErrorBody).error.code;
  const runs = async (c: Ctx) =>
    (
      await t
        .http()
        .get(`/projects/${c.projectId}/runs`)
        .set('Cookie', c.owner.cookie)
        .expect(200)
    ).body.data as { id: string; status: string }[];

  it('one call from CI makes one finished run, linked to the test cases', async () => {
    const c = await setup();
    const created = await t
      .http()
      .post(`/projects/${c.projectId}/test-cases`)
      .set('Cookie', c.owner.cookie)
      .send({ title: 'Signs in' })
      .expect(201);
    const { id: caseId, code: caseCode } = created.body.data as {
      id: string;
      code: string;
    };
    const res = await send(
      c,
      {
        'a.xml': MOCHA.replaceAll('PAY-12', caseCode),
        'b.xml': JEST,
        'c.xml': SUREFIRE,
      },
      {
        name: 'Cypress #7',
        branch: 'main',
        commitSha: 'abc123',
        environment: 'staging',
        ciProvider: 'github_actions',
        ciUrl: 'https://github.com/a/b/actions/runs/1',
        // an unset variable of the CI job
        build: '',
      },
    ).expect(201);
    const saved = res.body.data as Saved;
    expect(saved).toMatchObject({ tests: 7, linkedToCases: 1 });
    expect(saved.run).toMatchObject({
      name: 'Cypress #7',
      status: 'failed',
      trigger: 'ci',
      total: 7,
      passed: 2,
      failed: 3,
      flaky: 1,
      skipped: 1,
      branch: 'main',
      build: null,
      durationMs: 4 + 575 + 1_234_500,
    });
    expect(saved.url).toContain(`/executions/${saved.run.id}?project=`);
    const testCase = await t
      .http()
      .get(`/projects/${c.projectId}/test-cases/${caseId}`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(testCase.body.data.lastResult).toBe('passed');
    // the failures are grouped like those of the reporter
    for (let i = 0; i < 30; i++) {
      const g = await t
        .http()
        .get(`/projects/${c.projectId}/failures`)
        .set('Cookie', c.owner.cookie)
        .expect(200);
      if ((g.body.data as { length?: number }).length) break;
      await new Promise((r) => setTimeout(r, 100));
      if (i === 29) throw new Error('no failure groups');
    }
  });

  it('fills the run Veriqa asked CI for, and keeps the name of a scheduled one', async () => {
    const c = await setup();
    const queue = async (trigger: string, ago: string) =>
      (
        (
          await t.db.execute(sql`
            insert into test_runs (project_id, number, name, kind, status, trigger, environment, branch, created_at)
            values (${c.projectId}, 900 + (random() * 1000)::int, 'Nightly', 'automated', 'queued', ${trigger}, 'staging', 'main', now() - ${ago}::interval)
            returning id`)
        ).rows[0] as { id: string }
      ).id;
    const scheduled = await queue('schedule', '2 hours');
    const first = (
      await send(c, { 'a.xml': JEST }, { branch: 'main' }).expect(201)
    ).body.data as Saved;
    expect(first.run).toMatchObject({
      id: scheduled,
      name: 'Nightly',
      trigger: 'schedule',
    });
    // asked for too long ago, or another branch: a run of its own
    const old = await queue('ci', '4 hours');
    const recent = await queue('ci', '1 minute');
    const other = (
      await send(c, { 'a.xml': JEST }, { branch: 'dev' }).expect(201)
    ).body.data as Saved;
    expect([old, recent]).not.toContain(other.run.id);
    // a person's file never takes it
    const mine = (await upload(c, { 'a.xml': JEST }).expect(201)).body
      .data as Saved;
    expect([old, recent]).not.toContain(mine.run.id);
  });

  it('two tests of the same name stay two results', async () => {
    const c = await setup();
    const twice = `<testsuite name="A"><testcase name="same"><failure message="x"/><rerunFailure/></testcase></testsuite>`;
    const saved = (
      await send(c, { 'a.xml': twice, 'b.xml': twice.replace('"A"', '"B"') })
    ).body.data as Saved;
    expect(saved.run.total).toBe(2);
  });

  it('more than one batch of results', async () => {
    const c = await setup();
    const many = (n: number) =>
      `<testsuite name="Big">${Array.from({ length: n }, (_, i) => `<testcase name="t${i}" time="0.01"/>`).join('')}</testsuite>`;
    const saved = (await send(c, { 'a.xml': many(401) }).expect(201)).body
      .data as Saved;
    expect(saved.run).toMatchObject({
      total: 401,
      passed: 401,
      status: 'passed',
      ciProvider: 'junit',
      name: 'JUnit results',
    });
    const tooMany = await send(c, { 'a.xml': many(5001) }).expect(400);
    expect(code(tooMany.body)).toBe('JUNIT_TOO_MANY_TESTS');
  });

  it('says what is wrong with the files and saves nothing', async () => {
    const c = await setup();
    expect(code((await send(c, {}, { name: 'x' }).expect(400)).body)).toBe(
      'FILE_REQUIRED',
    );
    const bad = await send(c, { 'ok.xml': JEST, 'lỗi.xml': '<a>' }).expect(400);
    expect(code(bad.body)).toBe('JUNIT_INVALID');
    expect((bad.body as ErrorBody).error.details).toMatchObject({
      file: 'lỗi.xml',
    });
    expect(
      code((await send(c, { 'a.xml': '<testsuites/>' }).expect(400)).body),
    ).toBe('JUNIT_EMPTY');
    const big = Buffer.alloc(11 * 1024 * 1024, 'x');
    const large = await send(c, { 'a.xml': big, 'b.xml': big }).expect(413);
    expect(code(large.body)).toBe('JUNIT_TOO_LARGE');
    const field = await send(c, { 'a.xml': JEST }, { environment: 'moon' });
    expect(code(field.body)).toBe('VALIDATION_FAILED');
    expect(
      code((await send(c, { 'a.xml': JEST }, { colour: 'red' })).body),
    ).toBe('VALIDATION_FAILED');
    expect(await runs(c)).toEqual([]);
  });

  it('needs a token that may write results of this project', async () => {
    const c = await setup();
    const files = { 'a.xml': JEST };
    expect(
      code((await send(c, files, {}, 'Bearer nope').expect(401)).body),
    ).toBe('INVALID_API_TOKEN');
    const reader = await c.token(['mcp:read']);
    expect(code((await send(c, files, {}, reader).expect(403)).body)).toBe(
      'INSUFFICIENT_TOKEN_SCOPE',
    );
    const web = await c.project('WEB');
    expect(code((await send(c, files, {}, c.ci, web).expect(404)).body)).toBe(
      'PROJECT_NOT_FOUND',
    );
  });

  it('a member uploads by hand without alerting anyone; viewers and strangers cannot', async () => {
    const c = await setup();
    await t
      .http()
      .put(`/workspaces/${c.owner.workspaceId}/slack`)
      .set('Cookie', c.owner.cookie)
      .send({ webhookUrl: 'https://hooks.slack.com/services/T/B/x' });
    slack.length = 0;
    const saved = (await upload(c, { 'a.xml': JEST }).expect(201)).body
      .data as Saved;
    expect(saved.run).toMatchObject({
      status: 'failed',
      trigger: 'api',
      ciProvider: 'junit',
    });
    const inbox = async () =>
      (
        await t
          .http()
          .get(`/workspaces/${c.owner.workspaceId}/inbox`)
          .set('Cookie', c.owner.cookie)
          .expect(200)
      ).body.data.items as { title: string }[];
    expect((await inbox()).map((i) => i.title)).not.toContain('CI run failed');
    expect(slack).toEqual([]);
    // the same file from CI does
    await send(c, { 'a.xml': JEST }).expect(201);
    expect((await inbox()).map((i) => i.title)).toContain('CI run failed');
    expect(slack).toHaveLength(1);

    const stranger = await t.signUp('Other', 'other@veriqa.test');
    await upload(c, { 'a.xml': JEST }, stranger.cookie).expect(404);
    await t.db.execute(
      sql`insert into workspace_members (workspace_id, user_id, role) values (${c.owner.workspaceId}, ${stranger.userId}, 'viewer')`,
    );
    const viewer = await upload(c, { 'a.xml': JEST }, stranger.cookie);
    expect(viewer.status).toBe(403);
    await t
      .http()
      .post(`/projects/${c.projectId}/runs/import-junit`)
      .expect(401);
  });
});
