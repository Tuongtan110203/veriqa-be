import { sql } from 'drizzle-orm';
import {
  GithubRepoClient,
  type Pull,
  type RepoRef,
} from '../src/modules/automation/github-repo-client';
import { GithubCiClient } from '../src/modules/executions/github-ci-client';
import {
  brokenLocator,
  checkAgainst,
  failingLine,
  repoPath,
  safeLocator,
  swapLocator,
} from '../src/modules/healing/locator';
import { TokenService } from '../src/modules/security/token.service';
import { createTestApp, type ErrorBody } from './test-app';

jest.setTimeout(60_000);

const SPEC = `import { test, expect } from '@playwright/test';

test('pays merchant', async ({ page }) => {
  await page.goto('/pay');
  await page.getByTestId('pay-button').click();
  await expect(page.getByText('Paid')).toBeVisible();
});
`;

const ERROR = (locator: string) =>
  `Error: locator.click: Timeout 30000ms exceeded.\nCall log:\n  - waiting for ${locator}\n`;
const STACK = `    at tests/pay.spec.ts:5:42`;

const SNAPSHOT = `- main:
  - heading "Checkout" [level=1]
  - button "Pay now"
  - textbox "OTP code"`;

class FakeGithub extends GithubRepoClient {
  files = new Map<string, string>([['tests/pay.spec.ts', SPEC]]);
  branches: string[] = [];
  commits: { branch: string; path: string; content: string }[] = [];
  pulls: { title: string; head: string; body: string }[] = [];
  /** GitHub does not answer */
  down = false;
  pullState: Pull['state'] = 'open';
  listFiles = () =>
    this.down
      ? Promise.reject(new Error('GitHub is down'))
      : Promise.resolve(
          [...this.files.keys()].map((path) => ({ path, size: 1 })),
        );
  readFile = (_: RepoRef, path: string) =>
    Promise.resolve(this.files.get(path) ?? null);
  branchSha = () => Promise.resolve('sha-main');
  createBranch = (_: RepoRef, branch: string) => {
    this.branches.push(branch);
    return Promise.resolve();
  };
  commitFile = (_: RepoRef, branch: string, path: string, content: string) => {
    this.commits.push({ branch, path, content });
    return Promise.resolve('sha-fix');
  };
  openPull = (
    _: RepoRef,
    p: { title: string; head: string; base: string; body: string },
  ): Promise<Pull> => {
    this.pulls.push(p);
    return Promise.resolve({
      number: 40 + this.pulls.length,
      url: `https://github.com/acme/web/pull/${40 + this.pulls.length}`,
      state: 'open',
      headSha: 'sha-fix',
      author: 'veriqa-bot',
    });
  };
  getPull = (_: RepoRef, number: number): Promise<Pull> =>
    Promise.resolve({
      number,
      url: `https://github.com/acme/web/pull/${number}`,
      state: this.pullState,
      headSha: 'sha-fix',
      author: 'veriqa-bot',
    } as Pull);
  listOpenPulls = () => Promise.resolve([]);
  pullFiles = () => Promise.resolve([]);
  addComment = () => Promise.resolve('1');
  setStatus = () => Promise.resolve();
  updateComment = () => Promise.resolve();
}

const github = new FakeGithub();
const dispatched: { ref: string; inputs?: Record<string, string> }[] = [];
const ci = {
  dispatchWorkflow: (o: { ref: string; inputs?: Record<string, string> }) => {
    dispatched.push({ ref: o.ref, inputs: o.inputs });
    return Promise.resolve();
  },
};

describe('Self-healing locators (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    t = await createTestApp((b) =>
      b
        .overrideProvider(GithubRepoClient)
        .useValue(github)
        .overrideProvider(GithubCiClient)
        .useValue(ci),
    );
  });
  afterAll(async () => {
    await t.app.close();
  });
  beforeEach(async () => {
    await t.reset();
    dispatched.length = 0;
    github.files = new Map([['tests/pay.spec.ts', SPEC]]);
    github.branches.length = 0;
    github.commits.length = 0;
    github.pulls.length = 0;
    github.down = false;
    github.pullState = 'open';
  });

  async function setup() {
    const owner = await t.signUp('Owner', 'owner@veriqa.test');
    const project = await t
      .http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'PAY', name: 'Pay' })
      .expect(201);
    const projectId = project.body.data.id as string;
    const token = t.app.get(TokenService).encrypt('ghp_token');
    await t.db.execute(
      sql`insert into project_ci_connections (project_id, repo_owner, repo_name, default_branch, workflow_id, token_encrypted, token_last4) values (${projectId}, 'acme', 'web', 'main', 'ci.yml', ${token}, 'oken')`,
    );
    const api = await t
      .http()
      .post(`/workspaces/${owner.workspaceId}/api-tokens`)
      .set('Cookie', owner.cookie)
      .send({ name: 'CI', scopes: ['results:write'] })
      .expect(201);
    return {
      owner,
      projectId,
      auth: `Bearer ${api.body.data.token as string}`,
      url: `/projects/${projectId}/healing`,
    };
  }
  type Ctx = Awaited<ReturnType<typeof setup>>;

  type Fail = {
    title: string;
    errorMessage?: string;
    status?: 'passed' | 'flaky';
    browser?: string;
    retries?: number;
    filePath?: string;
    snapshot?: string;
    /** error of the step the test was in */
    step?: string;
  };
  /** One CI run whose tests failed with the given errors. */
  async function ciRun(c: Ctx, fails: Fail[], branch = 'main') {
    const base = `/ingest/projects/${c.projectId}/runs`;
    const run = await t
      .http()
      .post(base)
      .set('Authorization', c.auth)
      .send({ name: 'CI', environment: 'staging', branch })
      .expect(201);
    const runId = (run.body.data.runId ?? run.body.data.id) as string;
    const res = await t
      .http()
      .post(`${base}/${runId}/results`)
      .set('Authorization', c.auth)
      .send({
        results: fails.map((f) => ({
          title: f.title,
          status: f.status ?? 'failed',
          browser: f.browser ?? 'chromium',
          retries: f.retries ?? 0,
          filePath: 'filePath' in f ? f.filePath : 'tests/pay.spec.ts',
          ...(f.errorMessage && {
            errorMessage: f.errorMessage,
            stackTrace: STACK,
          }),
          ...(f.step && {
            steps: [
              { action: 'Navigate', status: 'passed' },
              { action: 'Click', status: 'failed', actual: f.step },
            ],
          }),
        })),
      })
      .expect(201);
    const inserted = res.body.data.inserted as { id: string }[];
    for (const [i, f] of fails.entries())
      if (f.snapshot)
        await t
          .http()
          .post(`${base}/${runId}/results/${inserted[i].id}/attachments`)
          .set('Authorization', c.auth)
          .attach('file', Buffer.from(f.snapshot), 'error-context.md')
          .expect(201);
    await t
      .http()
      .patch(`${base}/${runId}/finish`)
      .set('Authorization', c.auth)
      .send({})
      .expect(200);
    return { runId, resultIds: inserted.map((r) => r.id) };
  }

  const ai = (candidates: object[]) =>
    t.llm.queue.push({
      json: {
        cause: 'data-testid renamed',
        evidence: ['The button now reads "Pay now".'],
        candidates,
      },
      model: 'claude-opus-5-5',
      inputTokens: 10,
      outputTokens: 10,
    });
  const best = {
    locator: "page.getByRole('button', { name: 'Pay now' })",
    strategy: 'Role + accessible name',
    confidence: 0.97,
    rationale: 'Unique and visible.',
  };

  type Detail = {
    id: string;
    status: string;
    brokenLocator: string;
    line: number | null;
    cause: string;
    evidence: string[];
    hasSnapshot: boolean;
    candidates: { id: string; locator: string; confidence: number }[];
    pull: { number: number; url: string; branch: string } | null;
  };
  const get = (c: Ctx, path: string, cookie = c.owner.cookie) =>
    t.http().get(`${c.url}${path}`).set('Cookie', cookie);
  const post = (c: Ctx, path: string, body: object = {}) =>
    t.http().post(`${c.url}${path}`).set('Cookie', c.owner.cookie).send(body);
  async function firstEvent(c: Ctx) {
    const list = await get(c, '').expect(200);
    const id = list.body.data.items[0].id as string;
    return (await get(c, `/${id}`).expect(200)).body.data as Detail;
  }

  it('reads locator failures, checks candidates against the page and drops unsafe ones', async () => {
    const c = await setup();
    await ciRun(c, [
      {
        title: 'pays merchant',
        errorMessage: ERROR("getByTestId('pay-button')"),
        snapshot: SNAPSHOT,
      },
      // not a locator problem: an assertion on a found element
      {
        title: 'shows total',
        errorMessage: 'Error: expect(received).toBe(expected)\nExpected: 5',
      },
      // no test file in the report
      {
        title: 'no file',
        errorMessage: ERROR("getByTestId('x')"),
        filePath: undefined,
      },
    ]);
    ai([
      best,
      {
        locator: "page.getByRole('button', { name: 'Buy' })",
        strategy: 'Role',
        confidence: 0.9,
        rationale: 'Not on the page.',
      },
      {
        locator: "page.locator('a'); process.exit(1)",
        strategy: 'CSS',
        confidence: 0.99,
        rationale: 'Evil.',
      },
    ]);

    const scan = await post(c, '/scan').expect(200);
    expect(scan.body.data).toMatchObject({ created: 1, analyzed: 1 });

    const d = await firstEvent(c);
    expect(d).toMatchObject({
      status: 'pending_review',
      brokenLocator: "getByTestId('pay-button')",
      line: 5,
      cause: 'data-testid renamed',
      hasSnapshot: true,
    });
    // the unsafe one is gone; the one the page does not show lost most of its confidence
    expect(d.candidates.map((x) => x.locator)).toEqual([
      "getByRole('button', { name: 'Pay now' })",
      "getByRole('button', { name: 'Buy' })",
    ]);
    expect(d.candidates[0].confidence).toBe(0.97);
    expect(d.candidates[1].confidence).toBeLessThan(0.5);
    expect(d.evidence.join(' ')).toContain('does not contain');
    // where on the page each candidate is
    const page = d as unknown as {
      snapshot: string;
      candidates: { snapshotLines: number[] }[];
    };
    expect(page.snapshot).toBe(SNAPSHOT);
    const [found, missing] = page.candidates.map((x) => x.snapshotLines);
    expect(found.map((n) => SNAPSHOT.split('\n')[n - 1])).toEqual([
      expect.stringContaining('button "Pay now"'),
    ]);
    expect(missing).toEqual([]);

    // a second scan finds nothing new
    expect((await post(c, '/scan').expect(200)).body.data.created).toBe(0);
    const list = await get(c, '').expect(200);
    expect(list.body.data.counts.pending_review).toBe(1);
  });

  it('applies a locator through a pull request, verifies it and refuses a second review', async () => {
    const c = await setup();
    await ciRun(c, [
      {
        title: 'pays merchant',
        errorMessage: ERROR("getByTestId('pay-button')"),
        snapshot: SNAPSHOT,
      },
    ]);
    ai([best]);
    await post(c, '/scan').expect(200);
    const d = await firstEvent(c);

    await post(c, `/${d.id}/verify`).expect(409); // nothing to verify yet

    const ok = await post(c, `/${d.id}/approve`).expect(200);
    expect(ok.body.data.status).toBe('approved');
    expect(ok.body.data.pull).toMatchObject({ number: 41 });
    expect(github.commits).toHaveLength(1);
    expect(github.commits[0].path).toBe('tests/pay.spec.ts');
    expect(github.commits[0].content).toContain(
      "await page.getByRole('button', { name: 'Pay now' }).click();",
    );
    expect(github.commits[0].content).not.toContain('pay-button');
    expect(github.commits[0].content).toContain("getByText('Paid')");
    expect(github.pulls[0].body).toContain('Confidence 97%');

    await post(c, `/${d.id}/approve`).expect(409);
    await post(c, `/${d.id}/reject`).expect(409);

    const v = await post(c, `/${d.id}/verify`).expect(200);
    expect(v.body.data.triggered).toBe(true);
    expect(dispatched[0].ref).toBe(github.branches[0]);
    expect(dispatched[0].inputs?.spec).toBe('tests/pay\\.spec\\.ts');
    expect(dispatched[0].inputs).not.toHaveProperty('project');

    await post(c, `/${d.id}/verify`).send({ browser: 'firefox' }).expect(200);
    expect(dispatched[1].inputs?.project).toBe('firefox');
    for (const browser of ['$(id)', 'a; rm -rf /', '', ' x', 'x'.repeat(51)])
      await post(c, `/${d.id}/verify`).send({ browser }).expect(400);
    expect(dispatched).toHaveLength(2);
    dispatched.length = 1;
  });

  it('does not write when the broken locator is gone from the file, and can dismiss a suggestion', async () => {
    const c = await setup();
    await ciRun(c, [
      {
        title: 'pays merchant',
        errorMessage: ERROR("getByTestId('pay-button')"),
      },
    ]);
    ai([best]);
    await post(c, '/scan').expect(200);
    const d = await firstEvent(c);
    // no snapshot: the AI could not look at the page, so it cannot look sure
    expect(d.candidates[0].confidence).toBeLessThanOrEqual(0.7);

    github.files.set('tests/pay.spec.ts', 'test("x", async () => {});');
    const gone = await post(c, `/${d.id}/approve`).expect(409);
    expect((gone.body as ErrorBody).error.code).toBe(
      'HEAL_LOCATOR_NOT_IN_FILE',
    );
    expect(github.commits).toHaveLength(0);

    await post(c, `/${d.id}/approve`, {
      candidateId: '01a269ef-bdee-7d02-92c5-d3adc22e1dee',
    }).expect(404);
    const rejected = await post(c, `/${d.id}/reject`).expect(200);
    expect(rejected.body.data.status).toBe('rejected');
  });

  it('auto-apply opens the pull request only for a sure suggestion; off stops scanning; policy is admin-only', async () => {
    const c = await setup();
    expect((await get(c, '/policy').expect(200)).body.data).toMatchObject({
      mode: 'suggest',
      autoApplyMinConfidence: 0.95,
    });
    await t
      .http()
      .patch(`${c.url}/policy`)
      .set('Cookie', c.owner.cookie)
      .send({ mode: 'auto_apply', autoApplyMinConfidence: 0.95 })
      .expect(200);
    await t
      .http()
      .patch(`${c.url}/policy`)
      .set('Cookie', c.owner.cookie)
      .send({ autoApplyMinConfidence: 0.2 })
      .expect(400);

    await ciRun(c, [
      {
        title: 'pays merchant',
        errorMessage: ERROR("getByTestId('pay-button')"),
        snapshot: SNAPSHOT,
      },
    ]);
    ai([best]);
    const scan = await post(c, '/scan').expect(200);
    expect(scan.body.data.autoApplied).toBe(1);
    const d = await firstEvent(c);
    expect(d.status).toBe('auto_applied');
    expect(d.pull?.number).toBe(41);
    // requireRerun is on: the fix was sent to CI on its own branch
    expect(dispatched).toHaveLength(1);

    // a less sure suggestion waits for a person
    github.files.set('tests/pay.spec.ts', SPEC);
    await ciRun(c, [
      {
        title: 'pays merchant again',
        errorMessage: ERROR("getByTestId('pay-button')"),
        snapshot: SNAPSHOT,
      },
    ]);
    ai([{ ...best, confidence: 0.8 }]);
    await post(c, '/scan').expect(200);
    const list = await get(c, '').expect(200);
    expect(list.body.data.counts).toMatchObject({
      pending_review: 1,
      auto_applied: 1,
    });

    await t
      .http()
      .patch(`${c.url}/policy`)
      .set('Cookie', c.owner.cookie)
      .send({ mode: 'off' })
      .expect(200);
    const off = await post(c, '/scan').expect(409);
    expect((off.body as ErrorBody).error.code).toBe('HEAL_OFF');

    // a stranger sees nothing
    const other = await t.signUp('Other', 'other@veriqa.test');
    await get(c, '', other.cookie).expect(404);
  });

  it('parses Playwright errors and edits only the nearest occurrence', () => {
    expect(brokenLocator(ERROR("getByTestId('pay-button')"))).toBe(
      "getByTestId('pay-button')",
    );
    expect(
      brokenLocator(
        "expect(locator).toBeVisible()\nLocator: getByRole('button')\nTimeout 5000ms exceeded",
      ),
    ).toBe("getByRole('button')");
    expect(brokenLocator('Expected: 5\nReceived: 4')).toBeNull();
    expect(brokenLocator(null)).toBeNull();
    expect(failingLine(STACK, 'tests/pay.spec.ts')).toBe(5);
    expect(failingLine(null, 'a.spec.ts')).toBeNull();

    expect(safeLocator("page.getByRole('button', { name: 'Go' })")).toBe(
      "getByRole('button', { name: 'Go' })",
    );
    for (const bad of [
      'page.evaluate(() => 1)',
      "getByText('a'); drop()",
      "getByText('a'",
      "getByText('a')\nfoo()",
      'locator(`${x}`)',
      "getByText(')'))",
    ])
      expect(safeLocator(bad)).toBeNull();

    expect(
      checkAgainst("getByRole('button', { name: 'Pay now' })", SNAPSHOT),
    ).toBe('found');
    expect(checkAgainst("getByRole('button', { name: 'Buy' })", SNAPSHOT)).toBe(
      'missing',
    );
    expect(checkAgainst("getByLabel('OTP code')", SNAPSHOT)).toBe('found');
    expect(checkAgainst("getByTestId('x')", SNAPSHOT)).toBe('unknown');
    expect(checkAgainst("getByRole('button')", null)).toBe('unknown');

    const src = "a(getByTestId('x'));\nb();\nc(getByTestId('x'));";
    expect(swapLocator(src, "getByTestId('x')", "getByText('y')", 3)).toEqual({
      content: "a(getByTestId('x'));\nb();\nc(getByText('y'));",
      line: 3,
      from: "getByTestId('x')",
      to: "getByText('y')",
    });
    expect(swapLocator(src, "getByTestId('z')", 'q', 1)).toBeNull();
  });

  it('works with what GitHub Actions and Playwright really send', async () => {
    const c = await setup();
    github.files = new Map([
      [
        'tests/pay.spec.ts',
        SPEC.replace(
          "getByTestId('pay-button')",
          'getByRole("button", {\n    name: "Pay",\n  })',
        ),
      ],
    ]);
    const broken = "getByRole('button', { name: 'Pay' })";
    const onCi = '/home/runner/work/web/web/tests/pay.spec.ts';
    const call = `Call log:\n  - waiting for ${broken}\n`;
    await ciRun(c, [
      {
        title: 'whole test ran out of time',
        errorMessage: 'Test timeout of 30000ms exceeded.',
        step: `Error: locator.click: Test timeout of 30000ms exceeded.\n${call}`,
        filePath: onCi,
      },
      {
        title: 'visible',
        errorMessage: `Error: expect(locator).toBeVisible() failed\n\nLocator: ${broken}\nExpected: visible\nTimeout: 2000ms\nError: element(s) not found\n\n${call}`,
        filePath: onCi,
      },
      // out of time for another reason, and a step that failed on the way to another error
      {
        title: 'slow',
        errorMessage: 'Test timeout of 30000ms exceeded.',
        filePath: onCi,
      },
      {
        title: 'wrong total',
        errorMessage: 'Error: expect(received).toBe(expected)',
        step: ERROR(broken),
        filePath: onCi,
      },
      // a laptop: nobody knows where its repository starts
      {
        title: 'laptop',
        errorMessage: ERROR(broken),
        filePath: 'D:\\code\\web\\tests\\pay.spec.ts',
      },
    ]);
    ai([best]);
    ai([best]);
    const scan = await post(c, '/scan').expect(200);
    expect(scan.body.data).toMatchObject({ created: 2, analyzed: 2 });
    const asked = t.llm.calls.map((r) => r.user);
    expect(asked.every((u) => u.includes(`waiting for ${broken}`))).toBe(true);
    // the AI saw the code: the file was found in the repository
    expect(asked.every((u) => u.includes("page.goto('/pay')"))).toBe(true);

    const d = await firstEvent(c);
    expect(d).toMatchObject({ brokenLocator: broken, line: 5 });
    await post(c, `/${d.id}/approve`, {
      candidateId: d.candidates[0].id,
    }).expect(200);
    expect(github.commits[0].path).toBe('tests/pay.spec.ts');
    expect(github.commits[0].content).toBe(
      SPEC.replace(
        "getByTestId('pay-button')",
        'getByRole("button", { name: "Pay now" })',
      ),
    );
    expect(github.pulls[0].body).toContain(
      '- getByRole("button", {\n-     name: "Pay",\n-   })\n+ getByRole("button", { name: "Pay now" })',
    );
  });

  it('knows a missing element from one that was there', () => {
    const wait = "Call log:\n  - waiting for getByRole('button')\n";
    const there = '    - locator resolved to <button disabled>Pay</button>\n';
    const click = 'Error: locator.click: Timeout 5000ms exceeded.\n';
    expect(brokenLocator(click + wait)).toBe("getByRole('button')");
    // disabled, covered, still visible: a bug or a slow page, never the locator
    expect(brokenLocator(click + wait + there)).toBeNull();
    expect(
      brokenLocator(
        `Error: expect(locator).toBeHidden() failed\nLocator: getByRole('button')\nReceived: visible\nTimeout: 1000ms\n${wait}${there}`,
      ),
    ).toBeNull();
    expect(
      brokenLocator(
        `Error: locator.click: Error: strict mode violation: getByRole('button') resolved to 2 elements:\n${wait}`,
      ),
    ).toBe("getByRole('button')");

    const path = 'web/tests/pay.spec.ts';
    for (const [reported, inRepo] of [
      [`/home/runner/work/shop/shop/${path}`, path],
      [`/Users/runner/work/shop/shop/${path}`, path],
      [`/__w/shop/shop/${path}`, path],
      ['D:\\a\\shop\\shop\\web\\tests\\pay.spec.ts', path],
      [path, path],
      ['/builds/x/tests/pay.spec.ts', '/builds/x/tests/pay.spec.ts'],
    ])
      expect(repoPath(reported)).toBe(inRepo);
  });

  it('finds the locator however the file writes it', () => {
    const to = "getByRole('button', { name: 'Go' })";
    const swap = (source: string, broken: string, by = to) =>
      swapLocator(source, broken, by, null)?.content;
    const broken = "getByRole('button', { name: 'Send', exact: true })";
    for (const [source, expected] of [
      [`page.${broken}.click()`, `page.${to}.click()`],
      [
        'page.getByRole("button", {name:"Send",exact:true}).click()',
        'page.getByRole("button", { name: "Go" }).click()',
      ],
      [
        "page\n  .getByRole('button', {\n    name: 'Send',\n    exact: true,\n  })\n  .click()",
        `page\n  .${to}\n  .click()`,
      ],
      ['page.getByRole(`button`, { name: `Send`, exact: true })', `page.${to}`],
    ])
      expect(swap(source, broken)).toBe(expected);
    // quotes inside, on either side
    expect(swap('getByText("Don\'t save")', "getByText('Don\\'t save')")).toBe(
      'getByRole("button", { name: "Go" })',
    );
    expect(
      swap('locator("#a")', "locator('#a')", 'locator(\'[data-test="b"]\')'),
    ).toBe('locator(\'[data-test="b"]\')');
    expect(swap("getByText(/don't/i)", "getByText(/don't/i)", 'x')).toBe('x');
    // another locator, or a part of another name
    expect(swap("getByText('Send now')", "getByText('Send')")).toBeUndefined();
    expect(swap("myLocator('a')", "Locator('a')")).toBeUndefined();
    expect(swap('getByText("Send\')', "getByText('Send')")).toBeUndefined();
  });

  it('pages the list and counts every status, whatever the page or filter', async () => {
    const c = await setup();
    const { resultIds } = await ciRun(
      c,
      Array.from({ length: 12 }, (_, i) => ({
        title: `case ${i}`,
        errorMessage: ERROR("getByTestId('pay-button')"),
      })),
    );
    for (const [i, id] of resultIds.entries())
      await t.db.execute(sql`
        insert into heal_events (project_id, result_id, file_path, broken_locator, status, created_at)
        values (${c.projectId}, ${id}, 'tests/pay.spec.ts', ${`page.locator('#b${i}')`}, ${i < 11 ? 'pending_review' : 'rejected'}, now() - make_interval(mins => ${i}::int))`);
    type Body = {
      items: { id: string }[];
      counts: Record<string, number>;
    };
    const list = async (query: string) =>
      (await get(c, query).expect(200)).body.data as Body;

    const first = await list('?status=pending_review&page=1&pageSize=10');
    const last = await list('?status=pending_review&page=2&pageSize=10');
    expect([first.items.length, last.items.length]).toEqual([10, 1]);
    expect(new Set([...first.items, ...last.items].map((x) => x.id)).size).toBe(
      11,
    );
    expect(last.counts).toMatchObject({ pending_review: 11, rejected: 1 });
    expect((await list('?page=2&pageSize=10')).items).toHaveLength(2);
    expect((await list('?status=rejected&page=2&pageSize=10')).items).toEqual(
      [],
    );
    for (const bad of ['?page=0', '?pageSize=1000'])
      await get(c, bad).expect(400);
  });

  describe('one suggestion per broken test', () => {
    const LOST = ERROR("getByTestId('pay-button')");
    const fail: Fail = {
      title: 'pays merchant',
      errorMessage: LOST,
      snapshot: SNAPSHOT,
    };
    const pass: Fail = { title: 'pays merchant', status: 'passed' };
    type Item = {
      id: string;
      status: string;
      testTitle: string;
      failedAt: string;
    };
    const items = async (c: Ctx) =>
      (await get(c, '').expect(200)).body.data.items as Item[];
    const scan = async (c: Ctx) =>
      (await post(c, '/scan').expect(200)).body.data as {
        created: number;
        analyzed: number;
        removed: number;
      };
    /** What the scans of before left behind: one suggestion per failed result. */
    const leave = (
      c: Ctx,
      resultId: string,
      o: { path?: string; cause?: string } = {},
    ) =>
      t.db.execute(sql`
        insert into heal_events (project_id, result_id, file_path, broken_locator, cause)
        values (${c.projectId}, ${resultId}, ${o.path ?? 'tests/pay.spec.ts'}, ${brokenLocator(LOST)}, ${o.cause ?? null})`);

    it('counts retries, browsers, branches and older runs of a test as one', async () => {
      const c = await setup();
      const everywhere = [
        fail,
        { ...fail, retries: 1 },
        { ...fail, browser: 'firefox' },
      ];
      await ciRun(c, everywhere);
      await ciRun(c, everywhere, 'feature/pay');
      await ciRun(c, everywhere);
      ai([best]);
      expect(await scan(c)).toMatchObject({ created: 1, analyzed: 1 });
      const [only] = await items(c);
      expect(only.failedAt).toBe(new Date(only.failedAt).toISOString());

      // the same failure again, scanned twice at the same time: nothing new, the AI is not asked
      const asked = t.llm.calls.length;
      await ciRun(c, everywhere);
      const both = await Promise.all([scan(c), scan(c)]);
      expect(both.map((r) => r.created)).toEqual([0, 0]);
      expect(await items(c)).toHaveLength(1);
      expect(t.llm.calls).toHaveLength(asked);

      // another test, and another locator of the same test, are their own suggestions
      await ciRun(c, [
        { ...fail, title: 'pays again' },
        { ...fail, errorMessage: ERROR("getByTestId('otp')") },
      ]);
      ai([best]);
      ai([best]);
      expect((await scan(c)).created).toBe(2);
    });

    it('two scans at the same time suggest a failure once', async () => {
      const c = await setup();
      await ciRun(c, [fail]);
      ai([best]);
      const both = await Promise.all([scan(c), scan(c)]);
      // either of the two may come first
      expect(both.map((r) => r.created).sort()).toEqual([0, 1]);
      expect(await items(c)).toHaveLength(1);
    });

    it('leaves out a test that passes again, on its branch or on the default one', async () => {
      const c = await setup();
      await ciRun(c, [fail]);
      await ciRun(c, [pass]);
      expect((await scan(c)).created).toBe(0);

      // broken on a branch, fixed there and merged
      await ciRun(c, [fail], 'feature/pay');
      await ciRun(c, [pass], 'main');
      expect((await scan(c)).created).toBe(0);

      // passed on its second try: not broken
      await ciRun(c, [fail, { ...pass, status: 'flaky', retries: 1 }]);
      expect((await scan(c)).created).toBe(0);

      // green on some other branch says nothing about the default one
      await ciRun(c, [fail]);
      await ciRun(c, [pass], 'feature/other');
      ai([best]);
      expect((await scan(c)).created).toBe(1);

      // and once it passes, the suggestion nobody needed goes away
      await ciRun(c, [pass]);
      expect(await scan(c)).toMatchObject({ created: 0, removed: 1 });
      expect(await items(c)).toEqual([]);
    });

    it('leaves out tests whose file was deleted, unless GitHub cannot say', async () => {
      const c = await setup();
      const gone = { ...fail, title: 'old', filePath: 'tests/old.spec.ts' };
      const { resultIds } = await ciRun(c, [gone]);
      await leave(c, resultIds[0], { path: 'tests/old.spec.ts' });
      github.down = true;
      ai([best]);
      expect(await scan(c)).toMatchObject({ created: 0, removed: 0 });
      github.down = false;
      expect(await scan(c)).toMatchObject({ created: 0, removed: 1 });
      expect(await items(c)).toEqual([]);
    });

    it('cleans up the repeated suggestions of earlier scans and keeps the one the AI explained', async () => {
      const c = await setup();
      const ids: string[] = [];
      for (let i = 0; i < 3; i++)
        ids.push((await ciRun(c, [fail])).resultIds[0]);
      await leave(c, ids[0]);
      await leave(c, ids[1], { cause: 'renamed' });
      await leave(c, ids[2]);
      const explained = await t.db.execute(
        sql`select id from heal_events where cause is not null`,
      );
      expect(await scan(c)).toMatchObject({
        created: 0,
        analyzed: 0,
        removed: 2,
      });
      expect((await items(c)).map((x) => x.id)).toEqual([
        (explained.rows[0] as { id: string }).id,
      ]);
    });

    it('explains the ones an earlier scan had no turns left for', async () => {
      const c = await setup();
      await ciRun(
        c,
        Array.from({ length: 7 }, (_, i) => ({ ...fail, title: `case ${i}` })),
      );
      for (let i = 0; i < 7; i++) ai([best]);
      expect(await scan(c)).toMatchObject({ created: 7, analyzed: 5 });
      expect(await scan(c)).toMatchObject({ created: 0, analyzed: 2 });
      expect(await scan(c)).toMatchObject({ created: 0, analyzed: 0 });
      expect(await items(c)).toHaveLength(7);
    });

    it('does not bring back what was rejected or is being fixed', async () => {
      const c = await setup();
      await ciRun(c, [fail]);
      ai([best]);
      await scan(c);
      await post(c, `/${(await items(c))[0].id}/reject`).expect(200);
      await ciRun(c, [pass]);
      await ciRun(c, [fail]);
      expect((await scan(c)).created).toBe(0);
      // two weeks later, after it had passed, it may be worth a second look
      await t.db.execute(
        sql`update heal_events set reviewed_at = now() - interval '15 days'`,
      );
      ai([best]);
      expect((await scan(c)).created).toBe(1);

      // approved: its pull request is open, then merged, and the test still fails until CI runs again
      const [open] = (await items(c)).filter(
        (x) => x.status === 'pending_review',
      );
      await post(c, `/${open.id}/approve`).expect(200);
      await ciRun(c, [fail]);
      expect((await scan(c)).created).toBe(0);
      github.pullState = 'merged';
      expect((await scan(c)).created).toBe(0);
      expect((await get(c, `/${open.id}`)).body.data.pull.state).toBe('merged');

      // fixed, and broken again later
      await ciRun(c, [pass]);
      await ciRun(c, [fail]);
      ai([best]);
      expect((await scan(c)).created).toBe(1);

      // a pull request closed without merging fixed nothing
      github.pullState = 'open';
      const [next] = (await items(c)).filter(
        (x) => x.status === 'pending_review',
      );
      await post(c, `/${next.id}/approve`).expect(200);
      expect((await scan(c)).created).toBe(0);
      github.pullState = 'closed';
      ai([best]);
      expect((await scan(c)).created).toBe(1);
      // decided ones are history: never removed
      expect(await items(c)).toHaveLength(4);
    });
  });

  it('scans by itself after a failed CI run, only when an admin asked for it', async () => {
    const c = await setup();
    const fail = {
      title: 'pays merchant',
      errorMessage: ERROR("getByTestId('pay-button')"),
      snapshot: SNAPSHOT,
    };
    const events = async () =>
      (await get(c, '').expect(200)).body.data.items as { id: string }[];
    const patch = (body: object) =>
      t
        .http()
        .patch(`${c.url}/policy`)
        .set('Cookie', c.owner.cookie)
        .send(body);
    const settle = () => new Promise((r) => setTimeout(r, 400));

    await ciRun(c, [fail]);
    await settle();
    expect(await events()).toHaveLength(0);

    const saved = await patch({ autoScan: true }).expect(200);
    expect(saved.body.data.autoScan).toBe(true);
    ai([best]);
    await ciRun(c, [fail]);
    for (let i = 0; i < 40 && !(await events()).length; i++) await settle();
    // the earlier failure is still unhealed, so it is picked up too
    expect((await events()).length).toBeGreaterThan(0);

    // a fix being checked on CI shows how that run went
    const [first] = await events();
    const run = await t.db.execute(sql`select id from test_runs limit 1`);
    await t.db.execute(
      sql`update heal_events set verified_run_id = ${(run.rows[0] as { id: string }).id} where id = ${first.id}`,
    );
    const detail = await get(c, `/${first.id}`).expect(200);
    expect(detail.body.data.verification).toMatchObject({
      status: 'failed',
      failed: 1,
    });

    // whoever switched it on is no longer an admin: nothing is done in their name
    await t.db.execute(sql`delete from heal_events`);
    await t.db.execute(
      sql`update workspace_members set role = 'member' where user_id = ${c.owner.userId}`,
    );
    await ciRun(c, [fail]);
    await settle();
    expect(await events()).toHaveLength(0);
  });
});
