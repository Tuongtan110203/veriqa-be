import { sql } from 'drizzle-orm';
import { signature } from '../src/modules/pr-impact/services/pr-webhook.service';
import {
  type CommitStatus,
  GithubRepoClient,
  GithubRepoError,
  type Pull,
  type PullFile,
  type RepoRef,
} from '../src/modules/automation/github-repo-client';
import { GithubCiClient } from '../src/modules/executions/github-ci-client';
import {
  changeKeys,
  matchesContract,
  planGroups,
} from '../src/modules/pr-impact/change-sets';
import {
  analyze,
  areaOf,
  diffWords,
  kindOf,
  riskOf,
  sizeFactor,
  words,
} from '../src/modules/pr-impact/impact';
import { TokenService } from '../src/modules/security/token.service';
import {
  createTestApp,
  type ErrorBody,
  sessionCookie,
  TEST_PASSWORD,
} from './test-app';

jest.setTimeout(60_000);

type FakePull = Pull & { files: PullFile[] };
const file = (
  path: string,
  additions = 10,
  deletions = 2,
  patch = '@@ -1 +1 @@\n-old\n+new',
): PullFile => ({ path, status: 'modified', additions, deletions, patch });

/** A GitHub with a few pull requests; it remembers the comments written on them. */
class FakeGithub extends GithubRepoClient {
  pulls = new Map<number, FakePull>();
  /** pull requests of other repositories (owner/name); a repository not listed here has `pulls` */
  byRepo = new Map<string, Map<number, FakePull>>();
  /** files readFile serves, by "owner/name:path" */
  texts = new Map<string, string>();
  private of(r: RepoRef) {
    return this.byRepo.get(`${r.owner}/${r.repo}`) ?? this.pulls;
  }
  comments: { id: string; number: number; body: string }[] = [];
  fail: string | null = null;

  private ok() {
    if (this.fail) throw new GithubRepoError(this.fail, 401);
  }
  /** Every repository a call went to, as owner/name */
  seen: string[] = [];
  private visit(r: RepoRef) {
    this.seen.push(`${r.owner}/${r.repo}`);
  }
  listOpenPulls(r: RepoRef) {
    this.ok();
    this.visit(r);
    return Promise.resolve(
      [...this.of(r).values()].filter((p) => p.state === 'open'),
    );
  }
  getPull(r: RepoRef, number: number) {
    this.ok();
    this.visit(r);
    return Promise.resolve(this.of(r).get(number)!);
  }
  pullFiles(r: RepoRef, number: number) {
    this.visit(r);
    return Promise.resolve(this.of(r).get(number)!.files);
  }
  statuses: (CommitStatus & { sha: string })[] = [];
  setStatus(r: RepoRef, sha: string, status: CommitStatus) {
    this.ok();
    this.visit(r);
    this.statuses.push({ sha, ...status });
    return Promise.resolve();
  }
  addComment(r: RepoRef, number: number, body: string) {
    this.visit(r);
    const id = String(100 + this.comments.length);
    this.comments.push({ id, number, body });
    return Promise.resolve(id);
  }
  updateComment(_: RepoRef, id: string, body: string) {
    this.comments.find((c) => c.id === id)!.body = body;
    return Promise.resolve();
  }
  // not used here
  listFiles = () => Promise.resolve([]);
  readFile(r: RepoRef, path: string) {
    this.ok();
    return Promise.resolve(
      this.texts.get(`${r.owner}/${r.repo}:${path}`) ?? null,
    );
  }
  branchSha(r: RepoRef) {
    this.ok();
    this.visit(r);
    return Promise.resolve('x');
  }
  createBranch = () => Promise.resolve();
  commitFile = () => Promise.resolve('x');
  openPull = () => Promise.reject(new Error('not used'));
}

const github = new FakeGithub();
const dispatched: { ref: string; inputs?: Record<string, string> }[] = [];
const ci = {
  dispatchWorkflow: (o: { ref: string; inputs?: Record<string, string> }) => {
    dispatched.push({ ref: o.ref, inputs: o.inputs });
    return Promise.resolve();
  },
};

const pull = (
  number: number,
  title: string,
  files: PullFile[],
  extra: Partial<Pull> = {},
): FakePull => ({
  number,
  title,
  url: `https://github.com/acme/web/pull/${number}`,
  state: 'open',
  headSha: `sha-${number}`,
  author: 'dev',
  branch: `feature/${number}`,
  base: 'main',
  files,
  ...extra,
});

describe('Pull request impact (e2e)', () => {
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
    github.comments.length = 0;
    github.fail = null;
    github.byRepo.clear();
    github.texts.clear();
    github.pulls = new Map([
      [
        7,
        pull(7, 'Fix QR payment rounding', [
          file(
            'src/payments/qr-payment.service.ts',
            40,
            10,
            '@@ -9 +9 @@\n-  return Math.floor(amount);\n+  return chargeQrPayment(amount);',
          ),
          file(
            'src/payments/fee.ts',
            10,
            2,
            '+export const SERVICE_FEE = 0.011;',
          ),
        ]),
      ],
      [8, pull(8, 'Update README', [file('README.md', 3, 1)])],
      [
        9,
        pull(9, 'Rework login session', [
          file(
            'src/auth/session.service.ts',
            120,
            80,
            '+export function verifyLoginPassword(password: string) {}',
          ),
          file('tests/auth/login.spec.ts', 12, 2),
          file('package.json', 2, 1),
        ]),
      ],
    ]);
  });

  async function setup(connect = true, email = 'owner@veriqa.test') {
    const owner = await t.signUp('Owner', email);
    const project = await t
      .http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'PAY', name: 'Pay' })
      .expect(201);
    const projectId = project.body.data.id as string;
    const ids: Record<string, string> = {};
    // case codes are random since 0020: read them back
    const codes: Record<string, string> = {};
    const add = async (key: string, body: object) => {
      const res = await t
        .http()
        .post(`/projects/${projectId}/test-cases`)
        .set('Cookie', owner.cookie)
        .send({ steps: [{ action: 'Go', expected: 'Ok' }], ...body })
        .expect(201);
      ids[key] = res.body.data.id as string;
      codes[key] = res.body.data.code as string;
    };
    await add('qr', {
      title: 'Pay merchant with QR payment code',
      module: 'payments',
      tags: ['@smoke'],
    });
    await add('login', { title: 'Login with valid password', module: 'auth' });
    await add('profile', { title: 'Update profile name', module: 'profile' });
    await add('wallet', { title: 'Top up wallet' });
    // same module as the QR test, but nothing in a payment PR mentions it
    await add('statement', {
      title: 'Download monthly statement',
      module: 'payments',
    });
    if (connect) {
      const token = t.app.get(TokenService).encrypt('ghp_token');
      await t.db.execute(
        sql`insert into project_ci_connections (project_id, repo_owner, repo_name, default_branch, token_encrypted, token_last4) values (${projectId}, 'acme', 'web', 'main', ${token}, 'oken')`,
      );
    }
    return {
      owner,
      projectId,
      ids,
      codes,
      url: `/projects/${projectId}/pull-requests`,
    };
  }
  type Ctx = Awaited<ReturnType<typeof setup>>;

  const call = (
    c: Ctx,
    method: 'get' | 'post',
    path: string,
    cookie = c.owner.cookie,
  ) => t.http()[method](`${c.url}${path}`).set('Cookie', cookie);
  type Detail = {
    id: string;
    state: string;
    analysis: null | {
      riskScore: number;
      riskLevel: string;
      factors: { label: string; weight: number }[];
      areas: { id: string }[];
      selectedTests: number;
      totalTests: number;
      summary: string | null;
      commentPosted: boolean;
      outdated: boolean;
      files: { path: string; covered: boolean; kind: string }[];
      aiStatus: string | null;
      aiNote: string | null;
      changes: { id: string; covered: { code: string }[] }[];
      proposed: {
        id: string;
        title: string;
        status: string;
        changeTitle: string;
        priority: string;
        testCaseId: string | null;
      }[];
      tests: { code: string; kind: string; reason: string }[];
    };
  };
  type Item = {
    id: string;
    number: number;
    state: string;
    analysis: null | { outdated: boolean };
  };
  const items = (res: { body: unknown }) =>
    (res.body as { data: { items: Item[] } }).data.items;
  async function pullId(c: Ctx, number: number) {
    return items(await call(c, 'get', '').expect(200)).find(
      (p) => p.number === number,
    )!.id;
  }
  async function analyzed(c: Ctx, number: number) {
    const id = await pullId(c, number);
    const res = await call(c, 'post', `/${id}/analyze`).expect(200);
    return { id, d: res.body.data as Detail };
  }

  it('lists the open pull requests of the connected repository', async () => {
    const none = await setup(false, 'unconnected@veriqa.test');
    expect((await call(none, 'get', '').expect(200)).body.data).toEqual({
      connected: false,
      items: [],
    });
    const refused = await call(none, 'post', '/sync').expect(409);
    expect((refused.body as ErrorBody).error.code).toBe(
      'PR_REPO_NOT_CONNECTED',
    );

    const c = await setup();
    expect(items(await call(c, 'get', ''))).toEqual([]);
    const synced = await call(c, 'post', '/sync').expect(200);
    expect(synced.body.data).toMatchObject({
      connected: true,
      repos: ['acme/web'],
      failed: [],
    });
    expect(
      items(synced)
        .map((p) => p.number)
        .sort(),
    ).toEqual([7, 8, 9]);
    expect(items(synced)[0]).toMatchObject({
      state: 'open',
      analysis: null,
    });

    // a pull request that left the open list is looked up: merged
    github.pulls.get(8)!.state = 'merged';
    const again = await call(c, 'post', '/sync').expect(200);
    expect(
      items(again)
        .map((p) => p.number)
        .sort(),
    ).toEqual([7, 9]);
    const all = await call(c, 'get', '?state=all').expect(200);
    expect(items(all).find((p) => p.number === 8)!.state).toBe('merged');

    github.fail = 'Bad credentials';
    const down = await call(c, 'post', '/sync').expect(502);
    expect((down.body as ErrorBody).error.code).toBe('PR_GITHUB_FAILED');
  });

  it('finds the affected tests and explains the risk', async () => {
    const c = await setup();
    await call(c, 'post', '/sync');
    const { d } = await analyzed(c, 7);
    const a = d.analysis!;
    // only the test the change talks about; the module's other tests are left out
    expect(a.tests.map((x) => `${x.code}:${x.kind}`)).toEqual([
      `${c.codes.qr}:direct`,
    ]);
    expect(a.tests[0].reason).toContain(
      'qr-payment.service.ts mentions "payment"',
    );
    expect(a.areas.map((x) => x.id)).toEqual(['payments']);
    expect(a.files.map((f) => f.kind)).toEqual(['source', 'source']);
    expect(a.selectedTests).toBe(1);
    expect(a.totalTests).toBe(5);
    // the QR test mentions the payment change; nothing mentions the fee constant
    expect(Object.fromEntries(a.files.map((f) => [f.path, f.covered]))).toEqual(
      {
        'src/payments/fee.ts': false,
        'src/payments/qr-payment.service.ts': true,
      },
    );
    expect(a.riskScore).toBeGreaterThan(0);
    expect(a.factors.some((f) => /Sensitive code/.test(f.label))).toBe(true);

    // docs only: nothing to run, no risk
    const readme = (await analyzed(c, 8)).d.analysis!;
    expect(readme).toMatchObject({
      riskScore: 0,
      riskLevel: 'low',
      selectedTests: 0,
    });
    expect(readme.factors).toEqual([
      { label: 'Small, low-risk change', weight: 0 },
    ]);

    // a script that changed brings its tests; the sensitive and config changes show in the score
    const login = (await analyzed(c, 9)).d.analysis!;
    expect(login.tests.map((x) => x.code)).toContain(c.codes.login);
    expect(login.files.map((f) => `${f.path}:${f.kind}`).sort()).toEqual([
      'package.json:config',
      'src/auth/session.service.ts:source',
      'tests/auth/login.spec.ts:test',
    ]);
    expect(login.areas.map((x) => x.id).sort()).toEqual(['auth']);
    expect(login.factors.map((f) => f.label).join()).toMatch(
      /Sensitive code[\s\S]*Configuration/,
    );
    expect(login.riskScore).toBeGreaterThan(readme.riskScore);
    expect(login.riskLevel).toBe('medium');

    // analyzing again replaces, it does not pile up
    const id = await pullId(c, 7);
    await call(c, 'post', `/${id}/analyze`).expect(200);
    const rows = await t.db.execute(
      sql`select count(*)::int as n from pr_impact_analyses`,
    );
    expect(rows.rows[0]).toEqual({ n: 3 });
  });

  it('says when an analysis is out of date, and never trusts a stranger', async () => {
    const c = await setup();
    await call(c, 'post', '/sync');
    const { id } = await analyzed(c, 7);
    github.pulls.get(7)!.headSha = 'sha-new';
    await call(c, 'post', '/sync');
    const stale = await call(c, 'get', '').expect(200);
    expect(items(stale).find((p) => p.number === 7)!.analysis!.outdated).toBe(
      true,
    );
    const fresh = await call(c, 'post', `/${id}/analyze`).expect(200);
    expect((fresh.body.data as Detail).analysis!.outdated).toBe(false);

    const eve = await t.signUp('Eve', 'eve@veriqa.test');
    await call(c, 'get', `/${id}`, eve.cookie).expect(404);
    await call(c, 'get', '/not-a-uuid').expect(404);
    const other = await t
      .http()
      .post(`/workspaces/${eve.workspaceId}/projects`)
      .set('Cookie', eve.cookie)
      .send({ key: 'EVL', name: 'Evil' })
      .expect(201);
    await t
      .http()
      .get(`/projects/${other.body.data.id as string}/pull-requests/${id}`)
      .set('Cookie', eve.cookie)
      .expect(404);
  });

  it('reads the change with AI: what changed, which tests check it, which are missing', async () => {
    const c = await setup();
    await call(c, 'post', '/sync');
    const id = await pullId(c, 7);

    // no AI reply scripted: the rough match stands, and says so
    const rough = (await call(c, 'post', `/${id}/analyze`).expect(200)).body
      .data as Detail;
    expect(rough.analysis).toMatchObject({
      aiStatus: 'failed',
      changes: [],
      proposed: [],
    });
    expect(rough.analysis!.aiNote).toContain('No scripted reply');

    const missing = (title: string, changeId = 'C1') => ({
      changeId,
      title,
      preconditions: 'A merchant QR code',
      priority: 'high',
      type: 'functional',
      steps: [
        { action: 'Scan the QR code', expected: 'The amount shows' },
        { action: 'Confirm', expected: 'The fee is added to the total' },
      ],
    });
    t.llm.queue.push({
      json: {
        summary: 'QR payments now add a service fee.',
        changes: [
          {
            id: 'C1',
            title: 'A 1.1% service fee is added to QR payments',
            kind: 'behavior_change',
            description: 'The total includes the fee.',
            files: [
              'src/payments/qr-payment.service.ts',
              'src/payments/fee.ts',
            ],
          },
        ],
        covered: [
          {
            changeId: 'C1',
            code: c.codes.qr,
            reason: 'it pays by QR and checks the total',
          },
          {
            changeId: 'C1',
            code: 'PAY-99',
            reason: 'a test that does not exist',
          },
        ],
        missing: [
          missing('QR payment shows the service fee before confirming'),
          missing('QR payment rounds the fee to whole currency units'),
          missing('Pay merchant with QR payment code'), // already exists
          missing('Ghost', 'C9'), // a change that does not exist
        ],
      },
      model: 'claude-opus-5-5',
      inputTokens: 10,
      outputTokens: 10,
    });
    const d = (await call(c, 'post', `/${id}/analyze`).expect(200)).body
      .data as Detail;
    const a = d.analysis!;
    expect(a.aiStatus).toBe('done');
    expect(a.summary).toBe('QR payments now add a service fee.');
    expect(a.changes).toHaveLength(1);
    expect(a.changes[0].covered.map((x) => x.code)).toEqual([c.codes.qr]);
    // the tests to run are the ones the AI named, with its reason
    expect(a.tests.map((x) => x.code)).toEqual([c.codes.qr]);
    expect(a.tests[0].reason).toMatch(/^AI: A 1\.1% service fee/);
    expect(a.selectedTests).toBe(1);
    expect(a.files.every((f) => f.covered)).toBe(true);
    expect(a.factors.some((f) => /no matching test/.test(f.label))).toBe(false);
    expect(a.proposed.map((p) => p.title)).toEqual([
      'QR payment shows the service fee before confirming',
      'QR payment rounds the fee to whole currency units',
    ]);
    expect(a.proposed[0]).toMatchObject({
      status: 'proposed',
      changeTitle: 'A 1.1% service fee is added to QR payments',
      priority: 'high',
      testCaseId: null,
    });
    // what the AI was shown: the diff and the existing tests, nothing else of the project
    const prompt = t.llm.calls.at(-1)!.user;
    expect(prompt).toContain('chargeQrPayment');
    expect(prompt).toContain(
      `${c.codes.qr} | Pay merchant with QR payment code | payments`,
    );

    // accept one: a real draft test case tagged "new"
    const first = a.proposed[0].id;
    const accepted = (
      await call(c, 'post', `/${id}/proposed/${first}/accept`).expect(200)
    ).body.data as Detail;
    const done = accepted.analysis!.proposed.find((p) => p.id === first)!;
    expect(done.status).toBe('accepted');
    const made = await t
      .http()
      .get(`/projects/${c.projectId}/test-cases/${done.testCaseId!}`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(made.body.data).toMatchObject({
      title: 'QR payment shows the service fee before confirming',
      status: 'draft',
      priority: 'high',
      automated: false,
    });
    expect((made.body.data.tags as string[]).slice().sort()).toEqual([
      'new',
      'pr-7',
    ]);
    expect(made.body.data.steps).toHaveLength(2);
    // accepting twice makes no second test case
    await call(c, 'post', `/${id}/proposed/${first}/accept`).expect(200);
    const count = await t.db.execute(
      sql`select count(*)::int as n from test_cases where title = 'QR payment shows the service fee before confirming'`,
    );
    expect(count.rows[0]).toEqual({ n: 1 });

    // reject the other: it disappears from the list
    const second = a.proposed[1].id;
    const rejected = (
      await call(c, 'post', `/${id}/proposed/${second}/reject`).expect(200)
    ).body.data as Detail;
    expect(rejected.analysis!.proposed.map((p) => p.id)).toEqual([first]);

    // analyzing again keeps what was accepted and does not propose it twice
    t.llm.queue.push({
      json: {
        summary: 'Again.',
        changes: [
          {
            id: 'C1',
            title: 'Fee',
            kind: 'behavior_change',
            description: '',
            files: ['src/payments/fee.ts'],
          },
        ],
        covered: [],
        missing: [
          missing('QR payment shows the service fee before confirming'),
          missing('Refund keeps the fee'),
        ],
      },
      model: 'm',
      inputTokens: 1,
      outputTokens: 1,
    });
    const again = (await call(c, 'post', `/${id}/analyze`).expect(200)).body
      .data as Detail;
    expect(
      again.analysis!.proposed.map((p) => `${p.title}:${p.status}`).sort(),
    ).toEqual([
      'QR payment shows the service fee before confirming:accepted',
      'Refund keeps the fee:proposed',
    ]);
    // a change with no test at all is a gap
    expect(
      again.analysis!.files.find((f) => f.path === 'src/payments/fee.ts')!
        .covered,
    ).toBe(false);

    // accept everything left; unknown ids and other pull requests' proposals are not found
    const all = (
      await call(c, 'post', `/${id}/proposed/accept-all`).expect(200)
    ).body.data as Detail;
    expect(all.analysis!.proposed.every((p) => p.status === 'accepted')).toBe(
      true,
    );
    const other = await pullId(c, 9);
    await call(c, 'post', `/${other}/proposed/${first}/accept`).expect(404);
    await call(c, 'post', `/${id}/proposed/not-a-uuid/accept`).expect(404);

    // a pull request the AI cannot reach falls back to the rough match
    t.llm.queue.push(new Error('boom'));
    const down = (await call(c, 'post', `/${id}/analyze`).expect(200)).body
      .data as Detail;
    expect(down.analysis!.aiStatus).toBe('failed');

    // the comment tells what changed and what is missing
    const post = await call(c, 'post', `/${id}/comment`).expect(200);
    expect((post.body.data as Detail).analysis!.commentPosted).toBe(true);
  });

  it('keeps what fits in an AI reply, asks once more when it does not fit at all, and says where it broke', async () => {
    const c = await setup();
    await call(c, 'post', '/sync');
    const id = await pullId(c, 7);
    const ok = (json: unknown) => ({
      json,
      model: 'm',
      inputTokens: 1,
      outputTokens: 1,
    });
    const step = { action: 'Scan the QR code', expected: 'The fee shows' };

    // too long, a number where text goes, an item without a title, a test without steps: cut or dropped, not refused
    t.llm.queue.push(
      ok({
        summary: 'S'.repeat(900),
        changes: [
          {
            id: 'C1',
            title: 'T'.repeat(250),
            kind: 'something else',
            description: 42,
            files: ['src/payments/fee.ts', '', 7],
          },
          { id: 'C2', title: '', kind: 'bug_fix', description: '', files: [] },
        ],
        covered: [{ changeId: 'C1', code: 'NOPE-1', reason: 'R'.repeat(500) }],
        missing: [
          {
            changeId: 'C1',
            title: 'QR payment shows the fee',
            preconditions: 'P',
            priority: 'urgent',
            type: 'functional',
            steps: [step],
          },
          { changeId: 'C1', title: 'No steps at all', steps: [] },
        ],
      }),
    );
    const kept = (await call(c, 'post', `/${id}/analyze`).expect(200)).body
      .data as Detail;
    expect(kept.analysis!.aiStatus).toBe('done');
    expect(kept.analysis!.summary).toHaveLength(700);
    expect(kept.analysis!.changes).toHaveLength(1);
    expect(kept.analysis!.proposed.map((p) => [p.title, p.priority])).toEqual([
      ['QR payment shows the fee', 'medium'],
    ]);

    // a reply that is not the object asked for is asked again once
    let calls = t.llm.calls.length;
    t.llm.queue.push(
      ok(['not', 'an', 'object']),
      ok({
        summary: 'Second try.',
        changes: [],
        covered: [],
        missing: [],
      }),
    );
    const retried = (await call(c, 'post', `/${id}/analyze`).expect(200)).body
      .data as Detail;
    expect(t.llm.calls.length - calls).toBe(2);
    expect(retried.analysis).toMatchObject({
      aiStatus: 'done',
      summary: 'Second try.',
    });

    // wrong twice: the rough match stands and the note names the part that broke
    calls = t.llm.calls.length;
    t.llm.queue.push(ok('nope'), ok(null));
    const failed = (await call(c, 'post', `/${id}/analyze`).expect(200)).body
      .data as Detail;
    expect(t.llm.calls.length - calls).toBe(2);
    expect(failed.analysis!.aiStatus).toBe('failed');
    expect(failed.analysis!.aiNote).toMatch(/expected shape \(reply\)/);

    // any other AI error is not asked again
    calls = t.llm.calls.length;
    t.llm.queue.push(new Error('boom'));
    await call(c, 'post', `/${id}/analyze`).expect(200);
    expect(t.llm.calls.length - calls).toBe(1);
  });

  it('analyzes in the background: answers at once, shows it running, never twice, and keeps why it failed', async () => {
    const c = await setup();
    await call(c, 'post', '/sync');
    const id = await pullId(c, 7);
    type Live = Detail & { analyzing: boolean; analyzeError: string | null };
    const detail = async () =>
      (await call(c, 'get', `/${id}`).expect(200)).body.data as Live;
    const settle = async () => {
      for (let i = 0; i < 100 && (await detail()).analyzing; i++)
        await new Promise((r) => setTimeout(r, 50));
      return detail();
    };

    // hold the AI until the test lets it answer
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const generate = t.llm.generate.bind(t.llm);
    let asked = 0;
    t.llm.generate = async (req) => {
      asked++;
      await gate;
      return generate(req);
    };
    try {
      t.llm.queue.push({
        json: {
          summary: 'In the background.',
          changes: [],
          covered: [],
          missing: [],
        },
        model: 'm',
        inputTokens: 1,
        outputTokens: 1,
      });
      const started = (
        await call(c, 'post', `/${id}/analyze?background=true`).expect(200)
      ).body.data as Live;
      expect(started.analyzing).toBe(true);
      expect(started.analysis).toBeFalsy();
      const listed = (await call(c, 'get', '').expect(200)).body.data as {
        items: { id: string; analyzing: boolean }[];
      };
      expect(listed.items.find((p) => p.id === id)!.analyzing).toBe(true);

      // pressed again while it runs: the same run, no second AI call
      for (let i = 0; i < 50 && asked === 0; i++)
        await new Promise((r) => setTimeout(r, 20));
      await call(c, 'post', `/${id}/analyze?background=true`).expect(200);
      release();
      const done = await settle();
      expect(asked).toBe(1);
      expect(done).toMatchObject({ analyzing: false, analyzeError: null });
      expect(done.analysis).toMatchObject({
        aiStatus: 'done',
        summary: 'In the background.',
      });
    } finally {
      t.llm.generate = generate;
    }

    // GitHub refuses: the failure is kept for the page, and cleared by the next run
    github.fail = 'Bad credentials';
    try {
      await call(c, 'post', `/${id}/analyze?background=true`).expect(200);
      const broken = await settle();
      expect(broken.analyzing).toBe(false);
      expect(broken.analyzeError).toContain('Bad credentials');
    } finally {
      github.fail = null;
    }
    await call(c, 'post', `/${id}/analyze`).expect(200);
    expect((await detail()).analyzeError).toBeNull();
  });

  it('names each covering test with its id and title, and forgets a test case once it is deleted', async () => {
    const c = await setup();
    await call(c, 'post', '/sync');
    const id = await pullId(c, 7);
    t.llm.queue.push({
      json: {
        summary: 'Fee.',
        changes: [
          {
            id: 'C1',
            title: 'A service fee is added',
            kind: 'behavior_change',
            description: '',
            files: ['src/payments/fee.ts'],
          },
        ],
        covered: [{ changeId: 'C1', code: c.codes.qr, reason: 'pays by QR' }],
        missing: [],
      },
      model: 'm',
      inputTokens: 1,
      outputTokens: 1,
    });
    type Covered = { code: string; testCaseId: string; title: string };
    const a = (
      (await call(c, 'post', `/${id}/analyze`).expect(200)).body.data as Detail
    ).analysis!;
    const covered = a.changes[0].covered as Covered[];
    const caseId = (a.tests[0] as unknown as { testCaseId: string }).testCaseId;
    expect(covered).toEqual([
      {
        code: c.codes.qr,
        reason: 'pays by QR',
        testCaseId: caseId,
        title: 'Pay merchant with QR payment code',
      },
    ]);
    const listed = async () =>
      (
        (await call(c, 'get', '').expect(200)).body.data as {
          items: { id: string; analysis: { selectedTests: number } | null }[];
        }
      ).items.find((p) => p.id === id)!.analysis!.selectedTests;
    expect(await listed()).toBe(1);

    // deleted after the analysis: gone from the tests, the change and both counts
    await t
      .http()
      .delete(`/projects/${c.projectId}/test-cases/${caseId}`)
      .set('Cookie', c.owner.cookie)
      .expect(204);
    const after = (
      (await call(c, 'get', `/${id}`).expect(200)).body.data as Detail
    ).analysis!;
    expect(after.tests).toEqual([]);
    expect(after.changes[0].covered).toEqual([]);
    expect(after.selectedTests).toBe(0);
    expect(await listed()).toBe(0);
  });

  it('runs the affected scripts on the pull request branch', async () => {
    const c = await setup();
    await call(c, 'post', '/sync');
    const qr = await pullId(c, 7);
    expect(
      ((await call(c, 'post', `/${qr}/run`).expect(409)).body as ErrorBody)
        .error.code,
    ).toBe('PR_NOT_ANALYZED');
    await call(c, 'post', `/${qr}/analyze`);
    expect(
      ((await call(c, 'post', `/${qr}/run`).expect(409)).body as ErrorBody)
        .error.code,
    ).toBe('PR_NO_SCRIPTS');

    // the login test has a script
    await t.db.execute(sql`
      with s as (insert into scripts (project_id, path, content) values (${c.projectId}, 'tests/auth/login.spec.ts', 'x') returning id)
      insert into script_test_cases select s.id, ${c.ids.login} from s`);
    const login = await pullId(c, 9);
    await call(c, 'post', `/${login}/analyze`);
    // the screen offers CI only for tests that have a script
    const detail = await call(c, 'get', `/${login}`).expect(200);
    const tests = (
      detail.body as {
        data: { analysis: { tests: { code: string; hasScript: boolean }[] } };
      }
    ).data.analysis.tests;
    expect(tests.find((x) => x.code === c.codes.login)?.hasScript).toBe(true);
    const run = await call(c, 'post', `/${login}/run`).expect(200);
    expect(run.body.data).toMatchObject({
      triggered: true,
      scripts: 1,
      testsWithoutScript: 0,
    });
    expect(dispatched[0]).toEqual({
      ref: 'feature/9',
      inputs: { spec: 'tests/auth/login\\.spec\\.ts' },
    });
  });

  it('reads the code repository, and runs the tests of the tests repository on its default branch', async () => {
    const c = await setup();
    // the application code lives in acme/shop-app; acme/web stays the tests repository
    await t
      .http()
      .post(`/projects/${c.projectId}/services`)
      .set('Cookie', c.owner.cookie)
      .send({ name: 'shop', repoOwner: 'acme', repoName: 'shop-app' })
      .expect(201);
    github.seen.length = 0;
    await call(c, 'post', '/sync').expect(200);
    const login = await pullId(c, 9);
    await call(c, 'post', `/${login}/analyze`).expect(200);
    await call(c, 'post', `/${login}/comment`).expect(200);
    // listing, reading the diff and commenting all went to the code repository, never to the tests repository
    expect(github.seen.length).toBeGreaterThan(0);
    expect(new Set(github.seen)).toEqual(new Set(['acme/shop-app']));
    // the tests live in acme/web: a code pull request is not blamed for not changing them
    const qr = (await analyzed(c, 7)).d;
    expect(qr.analysis!.factors.map((f) => f.label)).not.toContain(
      'Source changed without any test change',
    );

    await t.db.execute(sql`
      with s as (insert into scripts (project_id, path, content) values (${c.projectId}, 'tests/auth/login.spec.ts', 'x') returning id)
      insert into script_test_cases select s.id, ${c.ids.login} from s`);
    const run = await call(c, 'post', `/${login}/run`).expect(200);
    expect(run.body.data).toMatchObject({
      triggered: true,
      onPullBranch: false,
    });
    // feature/9 exists only in the code repository: the workflow runs on the tests repository's default branch
    expect(dispatched[0]).toEqual({
      ref: 'main',
      inputs: { spec: 'tests/auth/login\\.spec\\.ts' },
    });
  });

  it('reads the tests repository when no separate code repository is set', async () => {
    const c = await setup();
    github.seen.length = 0;
    await call(c, 'post', '/sync').expect(200);
    expect(new Set(github.seen)).toEqual(new Set(['acme/web']));
    // the tests live here: a source change without a test change counts
    const qr = (await analyzed(c, 7)).d;
    expect(qr.analysis!.factors.map((f) => f.label)).toContain(
      'Source changed without any test change',
    );
  });

  describe('several services (microservices, monorepo folders) and their graph', () => {
    type Service = { id: string; name: string; pathPrefix: string };
    const svcUrl = (c: Ctx) => `/projects/${c.projectId}/services`;
    const svc = (c: Ctx, body: object, cookie = c.owner.cookie) =>
      t.http().post(svcUrl(c)).set('Cookie', cookie).send(body);
    const dep = (c: Ctx, body: object, cookie = c.owner.cookie) =>
      t
        .http()
        .post(`${svcUrl(c)}/dependencies`)
        .set('Cookie', cookie)
        .send(body);
    const caseOf = async (c: Ctx, title: string, tags: string[]) => {
      const res = await t
        .http()
        .post(`/projects/${c.projectId}/test-cases`)
        .set('Cookie', c.owner.cookie)
        .send({ title, tags, steps: [{ action: 'Go', expected: 'Ok' }] })
        .expect(201);
      return res.body.data as { id: string; code: string };
    };

    /** payment ← order ← checkout; checkout and catalog share acme/platform */
    async function shop() {
      const c = await setup();
      const add = async (body: object) =>
        (await svc(c, body).expect(201)).body.data as Service;
      const payment = await add({
        name: 'payment',
        repoOwner: 'acme',
        repoName: 'payment-svc',
        token: 'github_pat_payment_9999',
      });
      const order = await add({
        name: 'order',
        repoOwner: 'acme',
        repoName: 'order-svc',
      });
      const checkout = await add({
        name: 'checkout',
        repoOwner: 'acme',
        repoName: 'platform',
        pathPrefix: '/services/checkout',
      });
      const catalog = await add({
        name: 'catalog',
        repoOwner: 'acme',
        repoName: 'platform',
        pathPrefix: 'services/catalog/',
      });
      // no kind given: every link is followed the same way
      await dep(c, {
        fromServiceId: order.id,
        toServiceId: payment.id,
      }).expect(201);
      await dep(c, {
        fromServiceId: checkout.id,
        toServiceId: order.id,
      }).expect(201);
      const cases = {
        charge: await caseOf(c, 'Refund a captured card', ['@service:payment']),
        order: await caseOf(c, 'Place an order and see it confirmed', [
          'repo:order',
        ]),
        checkout: await caseOf(c, 'Checkout a basket of two items', [
          'checkout',
        ]),
        catalog: await caseOf(c, 'Browse the catalog', ['service:catalog']),
      };
      // the same number in two repositories is two pull requests
      github.byRepo.set(
        'acme/payment-svc',
        new Map([
          [
            1,
            pull(1, 'Rename amount field', [
              file(
                'api/openapi.yaml',
                4,
                4,
                '+      total_minor:\n-      amt:',
              ),
              file('src/capture.ts', 3, 1, '+const v = 1;'),
            ]),
          ],
        ]),
      );
      github.byRepo.set('acme/order-svc', new Map());
      github.byRepo.set(
        'acme/platform',
        new Map([
          [
            1,
            pull(1, 'Cart tweaks', [
              file('services/checkout/src/cart.ts', 2, 1, '+const v = 2;'),
            ]),
          ],
        ]),
      );
      return { c, payment, order, checkout, catalog, cases };
    }

    const byRepo = async (c: Ctx, repo: string, number: number) =>
      (
        (await call(c, 'get', '').expect(200)).body.data.items as (Item & {
          repo: string;
        })[]
      ).find((p) => p.repo === repo && p.number === number)!.id;

    it('reads every repository once, and keeps same-numbered pull requests apart', async () => {
      const { c } = await shop();
      github.seen.length = 0;
      const synced = await call(c, 'post', '/sync').expect(200);
      const data = synced.body.data as {
        repos: string[];
        failed: unknown[];
        items: { repo: string; number: number }[];
      };
      // the tests repository is not read once services are listed; acme/platform once for two services
      expect(data.repos.sort()).toEqual([
        'acme/order-svc',
        'acme/payment-svc',
        'acme/platform',
      ]);
      expect(github.seen.filter((x) => x === 'acme/platform')).toHaveLength(1);
      expect(github.seen).not.toContain('acme/web');
      expect(data.items.map((p) => `${p.repo}#${p.number}`).sort()).toEqual([
        'acme/payment-svc#1',
        'acme/platform#1',
      ]);
      expect(data.failed).toEqual([]);

      // one repository refusing does not stop the others
      github.byRepo.delete('acme/order-svc');
      const original = github.listOpenPulls.bind(github);
      github.listOpenPulls = (r: RepoRef) =>
        r.repo === 'order-svc'
          ? Promise.reject(new GithubRepoError('Not Found', 404))
          : original(r);
      try {
        const partly = await call(c, 'post', '/sync').expect(200);
        expect(partly.body.data.failed).toEqual([
          { repo: 'acme/order-svc', message: 'Not Found' },
        ]);
      } finally {
        github.listOpenPulls = original;
      }
    });

    it('follows the graph: a changed contract picks the tests of the services that use it', async () => {
      const { c, cases } = await shop();
      await call(c, 'post', '/sync').expect(200);
      const id = await byRepo(c, 'acme/payment-svc', 1);
      const res = await call(c, 'post', `/${id}/analyze`).expect(200);
      const a = (
        res.body.data as {
          repo: string;
          analysis: Detail['analysis'] & {
            services: {
              name: string;
              role: string;
              depth: number;
              via: string[];
              kind: string | null;
              files: number;
            }[];
          };
        }
      ).analysis;
      expect(res.body.data.repo).toBe('acme/payment-svc');
      expect(
        a.services.map((s) => [
          s.name,
          s.role,
          s.depth,
          s.via.join('>'),
          s.kind,
        ]),
      ).toEqual([
        ['payment', 'changed', 0, 'payment', null],
        ['order', 'dependent', 1, 'order>payment', 'calls'],
        ['checkout', 'dependent', 2, 'checkout>order>payment', 'calls'],
      ]);
      const test = (code: string) => a.tests.find((x) => x.code === code);
      // order reads payment's API: the contract changed, so its tests are likely affected
      expect(test(cases.order.code)).toMatchObject({ kind: 'direct' });
      expect(test(cases.order.code)!.reason).toContain('openapi.yaml');
      // checkout only reaches payment through order, payment's own test only shares the service
      expect(test(cases.checkout.code)).toMatchObject({ kind: 'indirect' });
      expect(test(cases.checkout.code)!.reason).toContain(
        'checkout → order → payment',
      );
      expect(test(cases.charge.code)).toMatchObject({ kind: 'indirect' });
      // catalog lives next to checkout but nothing links it to payment
      expect(test(cases.catalog.code)).toBeUndefined();
      expect(a.factors.map((f) => f.label).join('\n')).toMatch(
        /payment is used by 2 other services[\s\S]*Contract changed \(openapi\.yaml\)/,
      );
      expect(a.selectedTests).toBe(
        a.tests.filter((x) => x.kind === 'direct').length,
      );

      // the monorepo folder decides the service
      const cart = await byRepo(c, 'acme/platform', 1);
      const other = await call(c, 'post', `/${cart}/analyze`).expect(200);
      expect(
        (
          other.body.data as { analysis: { services: { name: string }[] } }
        ).analysis.services.map((s) => s.name),
      ).toEqual(['checkout']);
      const list = await call(c, 'get', '').expect(200);
      expect(
        (
          list.body.data.items as {
            repo: string;
            analysis: { services: string[] } | null;
          }[]
        ).find((p) => p.repo === 'acme/platform')!.analysis!.services,
      ).toEqual(['checkout']);
    });

    it('matches coverage to the repository it was measured in', async () => {
      const { c } = await shop();
      await call(c, 'post', '/sync').expect(200);
      // same path in two services: only the payment one counts for a payment pull request
      await t.db
        .execute(sql`insert into case_source_files (test_case_id, repo, path) values
        (${c.ids.profile}, 'payment', 'src/capture.ts'),
        (${c.ids.login}, 'acme/order-svc', 'src/capture.ts'),
        (${c.ids.wallet}, '', 'src/capture.ts')`);
      const id = await byRepo(c, 'acme/payment-svc', 1);
      const res = await call(c, 'post', `/${id}/analyze`).expect(200);
      const tests = (res.body.data as Detail).analysis!.tests;
      const reasons = new Map(tests.map((x) => [x.code, x.reason]));
      const code = async (caseId: string) =>
        (
          await t
            .http()
            .get(`/projects/${c.projectId}/test-cases/${caseId}`)
            .set('Cookie', c.owner.cookie)
            .expect(200)
        ).body.data.code as string;
      expect(reasons.get(await code(c.ids.profile))).toMatch(
        /^coverage: it runs/,
      );
      // coverage that does not name its repository still counts, as before
      expect(reasons.get(await code(c.ids.wallet))).toMatch(
        /^coverage: it runs/,
      );
      expect(reasons.has(await code(c.ids.login))).toBe(false);
    });

    it('checks what is declared, and who may declare it', async () => {
      const { c, payment, order, checkout } = await shop();
      const err = (res: { body: unknown }) =>
        (res.body as ErrorBody).error.code;
      // the graph as the screen reads it; tokens never leave the server
      const g = await t
        .http()
        .get(svcUrl(c))
        .set('Cookie', c.owner.cookie)
        .expect(200);
      expect(g.body.data.testsRepo).toBe('acme/web');
      expect(
        (g.body.data.services as Service[]).map(
          (s) => `${s.name}:${s.pathPrefix}`,
        ),
      ).toEqual([
        'catalog:services/catalog/',
        'checkout:services/checkout/',
        'order:',
        'payment:',
      ]);
      expect(g.body.data.dependencies).toHaveLength(2);
      expect(JSON.stringify(g.body)).not.toContain('github_pat_payment');
      expect(JSON.stringify(g.body)).toContain('9999');

      expect(
        err(
          await svc(c, {
            name: 'Bad Name',
            repoOwner: 'a',
            repoName: 'b',
          }).expect(400),
        ),
      ).toBe('VALIDATION_FAILED');
      expect(
        err(
          await svc(c, {
            name: 'order',
            repoOwner: 'acme',
            repoName: 'x',
          }).expect(409),
        ),
      ).toBe('SERVICE_NAME_TAKEN');
      expect(
        err(
          await svc(c, {
            name: 'cart2',
            repoOwner: 'ACME',
            repoName: 'Platform',
            pathPrefix: 'services/checkout',
          }).expect(409),
        ),
      ).toBe('SERVICE_PLACE_TAKEN');
      expect(
        err(
          await dep(c, {
            fromServiceId: order.id,
            toServiceId: order.id,
          }).expect(400),
        ),
      ).toBe('DEPENDENCY_SELF');
      expect(
        err(
          await dep(c, {
            fromServiceId: order.id,
            toServiceId: payment.id,
          }).expect(409),
        ),
      ).toBe('DEPENDENCY_EXISTS');
      // another kind of link between the same two is a second edge
      await dep(c, {
        fromServiceId: order.id,
        toServiceId: payment.id,
        kind: 'event',
      }).expect(201);
      expect(
        err(
          await dep(c, {
            fromServiceId: order.id,
            toServiceId: '00000000-0000-4000-8000-000000000000',
          }).expect(404),
        ),
      ).toBe('SERVICE_NOT_FOUND');
      expect(
        err(
          await dep(c, {
            fromServiceId: order.id,
            toServiceId: payment.id,
            kind: 'rpc',
          }).expect(400),
        ),
      ).toBe('VALIDATION_FAILED');

      // GitHub must let the token read the repository
      github.fail = 'Bad credentials';
      expect(
        err(
          await svc(c, {
            name: 'late',
            repoOwner: 'acme',
            repoName: 'late',
          }).expect(502),
        ),
      ).toBe('PR_GITHUB_FAILED');
      github.fail = null;

      // rename and move; a service of another project is not reachable
      const renamed = await t
        .http()
        .patch(`${svcUrl(c)}/${checkout.id}`)
        .set('Cookie', c.owner.cookie)
        .send({ name: 'cart', description: 'Basket and checkout' })
        .expect(200);
      expect(renamed.body.data).toMatchObject({
        name: 'cart',
        pathPrefix: 'services/checkout/',
      });
      const other = await setup(true, 'other@veriqa.test');
      await t
        .http()
        .patch(`/projects/${other.projectId}/services/${checkout.id}`)
        .set('Cookie', other.owner.cookie)
        .send({ name: 'x' })
        .expect(404);
      await t
        .http()
        .delete(`/projects/${other.projectId}/services/${checkout.id}`)
        .set('Cookie', other.owner.cookie)
        .expect(404);
      await t
        .http()
        .get(svcUrl(c))
        .set('Cookie', other.owner.cookie)
        .expect(404);

      // removing a service removes its edges
      await t
        .http()
        .delete(`${svcUrl(c)}/${order.id}`)
        .set('Cookie', c.owner.cookie)
        .expect(204);
      const after = await t
        .http()
        .get(svcUrl(c))
        .set('Cookie', c.owner.cookie)
        .expect(200);
      expect(after.body.data.dependencies).toEqual([]);
      await t
        .http()
        .delete(`${svcUrl(c)}/${order.id}`)
        .set('Cookie', c.owner.cookie)
        .expect(404);

      // viewers read, only admins change
      await t
        .http()
        .post(`/workspaces/${c.owner.workspaceId}/invitations`)
        .set('Cookie', c.owner.cookie)
        .send({ email: 'member@veriqa.test', role: 'member' })
        .expect(201);
      const joined = await t
        .http()
        .post('/auth/register')
        .send({
          name: 'Member',
          email: 'member@veriqa.test',
          password: TEST_PASSWORD,
          invitationToken: t.mailer.lastLinkToken('member@veriqa.test'),
        })
        .expect(201);
      const member = sessionCookie(joined);
      await t.http().get(svcUrl(c)).set('Cookie', member).expect(200);
      await svc(c, { name: 'm', repoOwner: 'a', repoName: 'b' }, member).expect(
        403,
      );
      await dep(
        c,
        { fromServiceId: checkout.id, toServiceId: payment.id },
        member,
      ).expect(403);
      await t
        .http()
        .get(`${svcUrl(c)}/suggestions`)
        .set('Cookie', member)
        .expect(403);
    });

    it('groups by branch or ticket key, never by generic branches or bare issue numbers', () => {
      expect(changeKeys({ branch: 'feat/password-10', title: 'x' })).toEqual([
        'branch:feat/password-10',
      ]);
      expect(changeKeys({ branch: 'develop', title: 'Release' })).toEqual([]);
      expect(changeKeys({ branch: 'release/2.1', title: 'x' })).toEqual([]);
      expect(
        changeKeys({
          branch: 'vqa-12-login',
          title: 'VQA-12: login, see #44, UTF-8',
        }),
      ).toEqual(['branch:vqa-12-login', 'ticket:VQA-12']);
      const pr = (id: string, repo: string, branch: string, title = 'x') => ({
        id,
        repo,
        branch,
        title,
        state: 'open',
        changeSetId: null,
        manual: false,
      });
      const plan = planGroups([
        pr('a', 'acme/be', 'feat/x'),
        pr('b', 'acme/fe', 'feat/x'),
        pr('c', 'acme/be', 'develop'),
        pr('d', 'acme/fe', 'develop'),
        pr('e', 'acme/be', 'fix/a', 'PAY-7 refunds'),
        pr('f', 'acme/fe', 'fix/b', 'PAY-7 refund screen'),
        pr('g', 'acme/fe', 'feat/only-here'),
      ]).join;
      expect(plan.get('a')).toBe('new:branch:feat/x');
      expect(plan.get('b')).toBe('new:branch:feat/x');
      expect(plan.has('c') || plan.has('d') || plan.has('g')).toBe(false);
      expect(plan.get('e')).toBe('new:ticket:PAY-7');
      expect(plan.get('f')).toBe('new:ticket:PAY-7');
      // a person's choice sticks
      expect(
        planGroups([
          { ...pr('a', 'acme/be', 'feat/x'), manual: true },
          pr('b', 'acme/fe', 'feat/x'),
        ]).join.size,
      ).toBe(0);
    });

    it('reads contract paths as globs inside the folder', () => {
      expect(
        matchesContract('src/auth/dto/login.dto.ts', '', ['src/**/dto/**']),
      ).toBe(true);
      expect(matchesContract('src/dto/a.ts', '', ['src/**/dto/**'])).toBe(true);
      expect(
        matchesContract('src/auth/auth.service.ts', '', ['src/**/dto/**']),
      ).toBe(false);
      expect(
        matchesContract('services/pay/src/x.controller.ts', 'services/pay/', [
          'src/*.controller.ts',
        ]),
      ).toBe(true);
      expect(
        matchesContract('other/src/x.controller.ts', 'services/pay/', [
          'src/*.controller.ts',
        ]),
      ).toBe(false);
      expect(matchesContract('lib/api/users.ts', '', ['lib/api/'])).toBe(true);
    });

    it('ties pull requests of two repositories, warns while a dependent has none, and lets a person regroup', async () => {
      const { c, payment, cases } = await shop();
      const err = (res: { body: unknown }) =>
        (res.body as ErrorBody).error.code;
      // payment's DTOs are what order relies on
      await t
        .http()
        .patch(`/projects/${c.projectId}/services/${payment.id}`)
        .set('Cookie', c.owner.cookie)
        .send({ contractPaths: [' src/**/dto/** ', ''] })
        .expect(200)
        .expect((r) =>
          expect(r.body.data.contractPaths).toEqual(['src/**/dto/**']),
        );
      github.byRepo.set(
        'acme/payment-svc',
        new Map([
          [
            5,
            pull(
              5,
              'Charge needs a currency',
              [
                file(
                  'src/charge/dto/charge.dto.ts',
                  3,
                  0,
                  '+  currency!: string;',
                ),
              ],
              {
                branch: 'feat/currency',
              },
            ),
          ],
        ]),
      );
      github.byRepo.set('acme/order-svc', new Map());
      github.byRepo.set('acme/platform', new Map());
      await call(c, 'post', '/sync').expect(200);
      const pay = await byRepo(c, 'acme/payment-svc', 5);
      type View = Detail & {
        repo: string;
        changeSet: null | {
          by: string;
          key: string;
          members: { repo: string; number: number }[];
        };
        warnings: { kind: string; message: string }[];
      };
      const first = (await call(c, 'post', `/${pay}/analyze`).expect(200)).body
        .data as View;
      // no openapi file: the declared contract path makes order's tests likely affected
      expect(
        first.analysis!.tests.find((x) => x.code === cases.order.code),
      ).toMatchObject({ kind: 'direct' });
      expect(first.changeSet).toBeNull();
      expect(first.warnings.map((w) => w.kind)).toEqual([
        'missing_pull_request',
      ]);
      expect(first.warnings[0].message).toMatch(
        /^order relies on charge\.dto\.ts/,
      );
      expect(first.analysis!.factors.map((f) => f.label)).toContain(
        'order relies on the changed contract and has no pull request alongside this one',
      );
      github.statuses.length = 0;
      const told = (await call(c, 'post', `/${pay}/status`).expect(200)).body
        .data as { state: string; description: string };
      expect(told.state).toBe('success');
      expect(told.description).toContain('1 cross-repository warning');
      await t
        .http()
        .patch(`${c.url}/settings`)
        .set('Cookie', c.owner.cookie)
        .send({ blockMerge: true })
        .expect(200);
      expect(
        (await call(c, 'post', `/${pay}/status`).expect(200)).body.data.state,
      ).toBe('pending');

      // order opens its side on the same branch: one change set, the warning is gone
      github.byRepo.set(
        'acme/order-svc',
        new Map([
          [
            9,
            pull(
              9,
              'Send the currency',
              [file('src/order.ts', 2, 1, '+currency')],
              { branch: 'feat/currency' },
            ),
          ],
        ]),
      );
      // an unrelated pull request of order on a generic branch stays alone
      github.byRepo.get('acme/order-svc')!.set(
        10,
        pull(10, 'Dependencies', [file('package.json', 1, 1)], {
          branch: 'develop',
        }),
      );
      const synced = await call(c, 'post', '/sync').expect(200);
      const listed = synced.body.data.items as {
        repo: string;
        number: number;
        changeSet: null | { size: number };
      }[];
      expect(listed.find((p) => p.number === 5)!.changeSet).toMatchObject({
        size: 2,
      });
      expect(listed.find((p) => p.number === 9)!.changeSet).toMatchObject({
        size: 2,
      });
      expect(listed.find((p) => p.number === 10)!.changeSet).toBeNull();

      // the AI reads the other side and says whether both agree
      t.llm.queue.push({
        json: {
          summary: 'Charges carry a currency.',
          changeSet: {
            verdict: 'mismatch',
            note: 'order sends "curr", payment reads "currency".',
          },
          changes: [],
          covered: [],
          missing: [],
        },
        model: 'm',
        inputTokens: 1,
        outputTokens: 1,
      });
      const second = (await call(c, 'post', `/${pay}/analyze`).expect(200)).body
        .data as View;
      expect(t.llm.calls.at(-1)!.user).toMatch(
        /<related_pull_requests>[\s\S]*repo="acme\/order-svc" number="9"[\s\S]*\+currency/,
      );
      expect(second.changeSet).toMatchObject({
        by: 'branch',
        key: 'feat/currency',
        members: [{ repo: 'acme/order-svc', number: 9 }],
      });
      expect(second.warnings.map((w) => w.kind)).toEqual(['mismatch']);
      expect(second.analysis!.factors.map((f) => f.label).join()).not.toMatch(
        /no pull request alongside/,
      );

      // merged alone: the other side still disagrees
      github.byRepo.get('acme/payment-svc')!.get(5)!.state = 'merged';
      await call(c, 'post', '/sync').expect(200);
      const order = await byRepo(c, 'acme/order-svc', 9);
      const half = (await call(c, 'get', `/${order}`).expect(200)).body
        .data as View;
      expect(half.warnings.map((w) => w.kind)).toContain('half_merged');

      // a person takes it out: it is not grouped again by the branch name
      const out = (
        await t
          .http()
          .delete(`${c.url}/${order}/change-set`)
          .set('Cookie', c.owner.cookie)
          .expect(200)
      ).body.data as View;
      expect(out.changeSet).toBeNull();
      await call(c, 'post', '/sync').expect(200);
      expect(
        ((await call(c, 'get', `/${order}`).expect(200)).body.data as View)
          .changeSet,
      ).toBeNull();
      // and puts the unrelated one with it by hand
      const other = await byRepo(c, 'acme/order-svc', 10);
      expect(
        err(
          await t
            .http()
            .post(`${c.url}/${order}/change-set`)
            .set('Cookie', c.owner.cookie)
            .send({ pullRequestId: order })
            .expect(400),
        ),
      ).toBe('CHANGE_SET_SELF');
      const joined = (
        await t
          .http()
          .post(`${c.url}/${order}/change-set`)
          .set('Cookie', c.owner.cookie)
          .send({ pullRequestId: other })
          .expect(200)
      ).body.data as View;
      expect(joined.changeSet).toMatchObject({
        by: 'hand',
        members: [{ number: 10 }],
      });
    });

    it('suggests dependencies the package.json files show', async () => {
      const { c, payment, checkout } = await shop();
      github.texts.set(
        'acme/payment-svc:package.json',
        JSON.stringify({ name: '@acme/payment-client' }),
      );
      github.texts.set(
        'acme/order-svc:package.json',
        JSON.stringify({
          name: '@acme/order',
          dependencies: { '@acme/payment-client': '1' },
        }),
      );
      github.texts.set(
        'acme/platform:services/checkout/package.json',
        JSON.stringify({ devDependencies: { '@acme/payment-client': '1' } }),
      );
      github.texts.set(
        'acme/platform:services/catalog/package.json',
        '{ not json',
      );
      const res = await t
        .http()
        .get(`/projects/${c.projectId}/services/suggestions`)
        .set('Cookie', c.owner.cookie)
        .expect(200);
      // order → payment is declared already
      expect(res.body.data.items).toEqual([
        {
          fromServiceId: checkout.id,
          toServiceId: payment.id,
          kind: 'library',
          reason: "checkout's package.json uses @acme/payment-client (payment)",
        },
      ]);
      expect(res.body.data.unreadable).toEqual([]);
    });
  });

  it('writes one comment on the pull request and edits it afterwards', async () => {
    const c = await setup();
    await call(c, 'post', '/sync');
    const id = await pullId(c, 7);
    expect(
      ((await call(c, 'post', `/${id}/comment`).expect(409)).body as ErrorBody)
        .error.code,
    ).toBe('PR_NOT_ANALYZED');
    await call(c, 'post', `/${id}/analyze`);

    const first = await call(c, 'post', `/${id}/comment`).expect(200);
    expect((first.body.data as Detail).analysis!.commentPosted).toBe(true);
    expect(github.comments).toHaveLength(1);
    expect(github.comments[0]).toMatchObject({ number: 7 });
    const body = github.comments[0].body;
    expect(body).toContain('Veriqa impact analysis');
    expect(body).toContain(`\`${c.codes.qr}\``);
    expect(body).toMatch(/Run 1 of 5 tests/);
    expect(body).not.toContain(c.codes.statement);
    expect(body).not.toContain('same modules');
    // no mention can reach a real GitHub user
    expect(body).not.toMatch(/@[a-z]/i);

    await call(c, 'post', `/${id}/comment`).expect(200);
    expect(github.comments).toHaveLength(1);
  });

  it('marks the analyzed commit: success that names what is left, pending only when the project blocks merges', async () => {
    const c = await setup();
    await call(c, 'post', '/sync');
    const id = await pullId(c, 7);
    await call(c, 'post', `/${id}/status`).expect(409);
    await call(c, 'post', `/${id}/analyze`);
    github.statuses.length = 0;

    const done = await call(c, 'post', `/${id}/status`).expect(200);
    expect(done.body.data).toMatchObject({ state: 'success' });
    expect(github.statuses[0]).toMatchObject({
      context: 'veriqa/impact',
      state: 'success',
      sha: github.pulls.get(7)!.headSha,
    });
    expect(github.statuses[0].description).toMatch(
      /^Risk \d+\/100 · 1 of 5 tests affected$/,
    );

    await t.db.execute(
      sql`insert into pr_proposed_tests (analysis_id, change_id, change_title, title) select id, 'c1', 'Fee', 'Fee is charged' from pr_impact_analyses limit 1`,
    );
    // default: a proposal nobody decided does not hold the merge, the description says it is there
    const told = await call(c, 'post', `/${id}/status`).expect(200);
    expect(told.body.data).toMatchObject({ state: 'success' });
    expect(told.body.data.description).toMatch(/· 1 proposed tests to review$/);

    const settings = `${c.url}/settings`;
    expect(
      (await t.http().get(settings).set('Cookie', c.owner.cookie).expect(200))
        .body.data,
    ).toEqual({ blockMerge: false });
    for (const bad of [{}, { blockMerge: 'yes' }, { blockMerge: true, x: 1 }])
      expect(
        (
          (
            await t
              .http()
              .patch(settings)
              .set('Cookie', c.owner.cookie)
              .send(bad)
              .expect(400)
          ).body as ErrorBody
        ).error.code,
      ).toBe('VALIDATION_FAILED');
    await t
      .http()
      .patch(settings)
      .set('Cookie', c.owner.cookie)
      .send({ blockMerge: true })
      .expect(200)
      .expect((r) => expect(r.body.data).toEqual({ blockMerge: true }));
    const waiting = await call(c, 'post', `/${id}/status`).expect(200);
    expect(waiting.body.data).toMatchObject({ state: 'pending' });
    // nothing left to decide: success even when merges may be blocked
    await t.db.execute(sql`update pr_proposed_tests set status = 'rejected'`);
    expect(
      (await call(c, 'post', `/${id}/status`).expect(200)).body.data.state,
    ).toBe('success');
    // another project keeps the default
    const other = await setup(true, 'other@veriqa.test');
    expect(
      (
        await t
          .http()
          .get(`${other.url}/settings`)
          .set('Cookie', other.owner.cookie)
          .expect(200)
      ).body.data,
    ).toEqual({ blockMerge: false });
    // and cannot see or change this one
    await t
      .http()
      .patch(settings)
      .set('Cookie', other.owner.cookie)
      .send({ blockMerge: false })
      .expect(404);

    github.fail = 'Resource not accessible by personal access token';
    const refused = await call(c, 'post', `/${id}/status`).expect(502);
    github.fail = null;
    expect((refused.body as ErrorBody).error.code).toBe('PR_GITHUB_FAILED');
  });

  it('picks the tests CI saw running a changed file, whatever their names', async () => {
    const c = await setup();
    const minted = await t
      .http()
      .post(`/workspaces/${c.owner.workspaceId}/api-tokens`)
      .set('Cookie', c.owner.cookie)
      .send({ name: 'CI', scopes: ['results:write'] })
      .expect(201);
    const bearer = `Bearer ${(minted.body as { data: { token: string } }).data.token}`;
    const ci = (path: string) =>
      t
        .http()
        .post(`/ingest/projects/${c.projectId}/runs${path}`)
        .set('Authorization', bearer);
    const run = await ci('')
      .send({ name: 'nightly', environment: 'staging' })
      .expect(201);
    const runId = (run.body as { data: { id: string } }).data.id;
    // the profile test is "Update profile name": nothing in a payment change mentions it
    const sent = await ci(`/${runId}/results`)
      .send({
        results: [
          {
            title: 'update profile',
            caseCode: c.codes.profile,
            status: 'passed',
          },
        ],
      })
      .expect(201);
    const resultId = (sent.body as { data: { inserted: { id: string }[] } })
      .data.inserted[0].id;
    await ci(`/${runId}/results/${resultId}/attachments`)
      .attach(
        'file',
        Buffer.from(
          JSON.stringify(['/home/ci/web/src/payments/fee.ts', 'src/x.ts']),
        ),
        'veriqa-coverage.json',
      )
      .expect(201);

    await call(c, 'post', '/sync');
    const a = (await analyzed(c, 7)).d.analysis!;
    const hit = a.tests.find((x) => x.code === c.codes.profile)!;
    expect(hit).toMatchObject({
      kind: 'direct',
      reason: 'coverage: it runs fee.ts',
    });
    expect(a.files.every((f) => f.covered)).toBe(true);
  });

  it('applies the role matrix', async () => {
    const c = await setup();
    await call(c, 'post', '/sync');
    const id = await pullId(c, 7);
    await t
      .http()
      .post(`/workspaces/${c.owner.workspaceId}/invitations`)
      .set('Cookie', c.owner.cookie)
      .send({ email: 'view@veriqa.test', role: 'viewer' })
      .expect(201);
    const joined = await t
      .http()
      .post('/auth/register')
      .send({
        name: 'Viewer',
        email: 'view@veriqa.test',
        password: TEST_PASSWORD,
        invitationToken: t.mailer.lastLinkToken('view@veriqa.test'),
      })
      .expect(201);
    const viewer = sessionCookie(joined);
    await t.http().get(c.url).expect(401);
    await call(c, 'get', '', viewer).expect(200);
    await call(c, 'get', `/${id}`, viewer).expect(200);
    for (const action of [
      'sync',
      `${id}/analyze`,
      `${id}/analyze?background=true`,
      `${id}/proposed/accept-all`,
      `${id}/run`,
      `${id}/comment`,
      `${id}/status`,
    ])
      await call(c, 'post', `/${action}`, viewer).expect(403);
    await call(c, 'get', '/settings', viewer).expect(200);
    await t
      .http()
      .patch(`${c.url}/settings`)
      .set('Cookie', viewer)
      .send({ blockMerge: true })
      .expect(403);
  });

  it('scores the lines people wrote, and a missing test change only where tests live', () => {
    const f = (path: string, additions: number, covered = true) => ({
      path,
      additions,
      deletions: 0,
      covered,
    });
    // lock files are dependencies, not source; workflows are configuration
    for (const p of [
      'package-lock.json',
      'web/yarn.lock',
      'pnpm-lock.yaml',
      'go.sum',
      'Cargo.lock',
      'poetry.lock',
      'Gemfile.lock',
      'composer.lock',
      '.github/workflows/ci.yml',
      'package.json',
    ])
      expect([p, kindOf(p)]).toEqual([p, 'config']);
    expect(kindOf('src/lock.ts')).toBe('source');
    expect(kindOf('src/go.summary.ts')).toBe('source');

    // a dependency bump: thousands of generated lines are not a big change
    const bump = [f('package.json', 1), f('package-lock.json', 4000)];
    expect(sizeFactor(bump)).toEqual({
      label: '1 lines changed in 1 file (lock files not counted)',
      weight: 0,
    });
    expect(riskOf(bump, []).factors).toEqual([
      { label: 'Configuration or dependencies changed (2)', weight: 10 },
    ]);
    // boundaries of the size factor
    for (const [lines, weight] of [
      [50, 0],
      [51, 8],
      [200, 8],
      [201, 16],
      [600, 16],
      [601, 25],
    ])
      expect(sizeFactor([f('src/a.ts', lines)]).weight).toBe(weight);
    expect(sizeFactor([f('src/a.ts', 10)]).label).toBe(
      '10 lines changed in 1 file',
    );

    const source = [f('src/payments/fee.ts', 10)];
    const label = 'Source changed without any test change';
    expect(riskOf(source, []).factors.map((x) => x.label)).toContain(label);
    expect(
      riskOf(source, [], [], { testsHere: true }).factors.map((x) => x.label),
    ).toContain(label);
    // tests in another repository: this pull request could never change them
    expect(
      riskOf(source, [], [], { testsHere: false }).factors.map((x) => x.label),
    ).not.toContain(label);
    // a test change in the pull request: no factor either way
    expect(
      riskOf([...source, f('tests/fee.spec.ts', 5)], []).factors.map(
        (x) => x.label,
      ),
    ).not.toContain(label);
  });

  it('reasons about names, not about code', () => {
    expect(words('PaymentsService')).toEqual(['payment']);
    // a folder "auth" is the module "Authentication"; "pay" is too short to guess from
    const auth = analyze(
      [
        {
          path: 'src/auth/login.ts',
          additions: 5,
          deletions: 1,
          status: 'modified',
        },
      ],
      [
        {
          id: 'a',
          code: 'X-1',
          title: 'Verify login',
          module: 'Authentication',
          suite: 'Login',
          tags: [],
          automated: false,
          lastResult: 'not_run',
          quarantined: false,
        },
        {
          id: 'b',
          code: 'X-2',
          title: 'Pay a bill',
          module: 'Payments',
          suite: null,
          tags: [],
          automated: false,
          lastResult: 'not_run',
          quarantined: false,
        },
      ],
      [],
    );
    expect(auth.impacted.map((i) => i.caseId)).toEqual(['a']);

    // a change to the lockout rule: the test about it is likely, the others of the module only share it
    const lock = analyze(
      [
        {
          path: 'src/auth/login.ts',
          additions: 2,
          deletions: 1,
          status: 'modified',
          patch:
            '@@ -1 +1,2 @@\n-export const MAX_FAILED_ATTEMPTS = 3;\n+export const MAX_FAILED_ATTEMPTS = 5;',
        },
      ],
      [
        {
          id: 'l',
          code: 'X-1',
          title: 'Account locked after five failed attempts',
          module: 'Authentication',
          suite: null,
          tags: [],
          automated: false,
          lastResult: 'not_run',
          quarantined: false,
        },
        {
          id: 'v',
          code: 'X-2',
          title: 'Password visibility toggle',
          module: 'Authentication',
          suite: null,
          tags: [],
          automated: false,
          lastResult: 'not_run',
          quarantined: false,
        },
      ],
      [],
    );
    expect(
      Object.fromEntries(lock.impacted.map((i) => [i.caseId, i.kind])),
    ).toEqual({ l: 'direct' });
    expect(lock.impacted.find((i) => i.caseId === 'l')!.reason).toContain(
      '"failed"',
    );
    expect(
      diffWords('+++ b/x\n-const OLD_LIMIT = 1\n+let maxRetries = 2\n context'),
    ).toEqual(new Set(['limit', 'max', 'retry']));
    expect(words('src/utils/index.ts')).toEqual([]);
    expect(areaOf('src/modules/billing/invoice.ts')).toBe('billing');
    expect(areaOf('package.json')).toBe('package');
    const cases = [
      {
        id: 'a',
        code: 'X-1',
        title: 'Create invoice',
        module: null,
        suite: 'Billing',
        tags: [],
        automated: true,
        lastResult: 'failed',
        quarantined: false,
      },
    ];
    const r = analyze(
      [
        {
          path: 'src/billing/invoice.ts',
          additions: 700,
          deletions: 5,
          status: 'modified',
        },
        {
          path: 'package.json',
          additions: 1,
          deletions: 1,
          status: 'modified',
        },
      ],
      cases,
      [],
    );
    expect(r.impacted).toEqual([
      expect.objectContaining({ caseId: 'a', kind: 'direct' }),
    ]);
    expect(r.level).toBe('high');
    expect(r.score).toBeLessThanOrEqual(100);
    expect(analyze([], cases, [])).toMatchObject({
      score: 0,
      level: 'low',
      impacted: [],
    });
  });

  it('accepts only calls GitHub signed, and analyzes the pull request by itself', async () => {
    const c = await setup();
    github.pulls.set(7, {
      number: 7,
      title: 'QR payment change',
      url: 'https://github.com/acme/web/pull/7',
      state: 'open',
      author: 'dev',
      headSha: 'abc',
      headRef: 'feat/qr',
      baseRef: 'main',
      additions: 1,
      deletions: 0,
      changedFiles: 1,
      files: [
        {
          path: 'src/payments/qr.ts',
          status: 'modified',
          additions: 1,
          deletions: 0,
          patch: '+ const qr = payMerchant();',
        },
      ],
    } as FakePull);
    const made = await t
      .http()
      .post(`${c.url}/webhook`)
      .set('Cookie', c.owner.cookie)
      .expect(201);
    const { secret, url } = made.body.data as { secret: string; url: string };
    expect(url).toContain(`/webhooks/github/${c.projectId}`);
    const shown = await t
      .http()
      .get(`${c.url}/webhook`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(shown.body.data).toMatchObject({ enabled: true });
    expect(JSON.stringify(shown.body)).not.toContain(secret);

    const body = JSON.stringify({
      action: 'opened',
      pull_request: {
        number: 7,
        author_association: 'MEMBER',
        head: { repo: { full_name: 'acme/web' } },
      },
      repository: { full_name: 'acme/web' },
      sender: { login: 'dev' },
    });
    const send = (sig: string, event = 'pull_request', text = body) =>
      t
        .http()
        .post(`/webhooks/github/${c.projectId}`)
        .set('Content-Type', 'application/json')
        .set('X-GitHub-Event', event)
        .set('X-Hub-Signature-256', sig)
        .send(text);
    const good = signature(secret, Buffer.from(body));

    await send(signature('wrong-secret', Buffer.from(body))).expect(401);
    await send(good, 'pull_request', body.replace('7', '8')).expect(401);
    await send('sha256=short').expect(401);
    await t
      .http()
      .post('/webhooks/github/00000000-0000-7000-8000-000000000000')
      .set('X-Hub-Signature-256', good)
      .send({})
      .expect(401);

    const ping = await send(good, 'ping').expect(202);
    expect(ping.body.data).toEqual({ accepted: false });
    const hit = await send(good).expect(202);
    expect(hit.body.data).toEqual({ accepted: true });
    github.statuses.length = 0;

    let titles: string[] = [];
    for (let i = 0; i < 100 && !titles.length; i++) {
      await new Promise((r) => setTimeout(r, 50));
      const inbox = await t
        .http()
        .get(`/workspaces/${c.owner.workspaceId}/inbox`)
        .set('Cookie', c.owner.cookie)
        .expect(200);
      titles = (inbox.body.data.items as { title: string }[]).map(
        (x) => x.title,
      );
    }
    expect(titles).toContain('A pull request was analyzed');
    // and marked on GitHub without being asked
    expect(github.statuses.map((x) => x.context)).toEqual(['veriqa/impact']);
    const list = await t
      .http()
      .get(c.url)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(JSON.stringify(list.body.data)).toContain('QR payment change');

    await t
      .http()
      .delete(`${c.url}/webhook`)
      .set('Cookie', c.owner.cookie)
      .expect(204);
    await send(good).expect(401);
  });

  describe('analysis that follows itself (risk, accepted tests, webhook)', () => {
    type Full = Detail & {
      analysis: Detail['analysis'] & {
        changes: { id: string; covered: { code: string }[] }[];
      };
    };
    const reply = (
      covered: { changeId: string; code: string; reason: string }[],
      missing: string[] = [],
    ) => ({
      json: {
        summary: 'QR payments now add a service fee.',
        changes: [
          {
            id: 'C1',
            title: 'A service fee is added to QR payments',
            kind: 'behavior_change',
            description: 'The total includes the fee.',
            files: [
              'src/payments/qr-payment.service.ts',
              'src/payments/fee.ts',
            ],
          },
        ],
        covered,
        missing: missing.map((title) => ({
          changeId: 'C1',
          title,
          preconditions: 'A merchant QR code',
          priority: 'high',
          type: 'functional',
          steps: [{ action: 'Pay by QR', expected: 'The fee is in the total' }],
        })),
      },
      model: 'm',
      inputTokens: 1,
      outputTokens: 1,
    });

    it('speaks only of the tests it kept when it scores the risk', async () => {
      const c = await setup();
      // the rough word match picks the QR test, which failed last time; the AI says it does not check the change
      await t.db.execute(
        sql`update test_cases set last_result = 'failed' where id = ${c.ids.qr}`,
      );
      await call(c, 'post', '/sync');
      const id = await pullId(c, 7);
      t.llm.queue.push(reply([], ['QR shows the fee']));
      const a = (
        (await call(c, 'post', `/${id}/analyze`).expect(200)).body.data as Full
      ).analysis;
      expect(a.tests.filter((x) => x.kind === 'direct')).toEqual([]);
      expect(a.selectedTests).toBe(0);
      const labels = a.factors.map((f) => f.label).join('\n');
      expect(labels).not.toMatch(/failed in the last run/);
      expect(labels).toMatch(/2 changed files have no matching test/);
      expect(a.riskScore).toBe(a.factors.reduce((n, f) => n + f.weight, 0));

      // when the AI names that test, its failure counts
      t.llm.queue.push(
        reply([{ changeId: 'C1', code: c.codes.qr, reason: 'pays by QR' }]),
      );
      const b = (
        (await call(c, 'post', `/${id}/analyze`).expect(200)).body.data as Full
      ).analysis;
      expect(b.factors.map((f) => f.label)).toContain(
        '1 affected test failed in the last run',
      );
    });

    it('takes an accepted test into the analysis at once, without asking the AI again', async () => {
      const c = await setup();
      await call(c, 'post', '/sync');
      const id = await pullId(c, 7);
      t.llm.queue.push(reply([], ['QR shows the fee', 'QR fee is rounded']));
      const before = (
        (await call(c, 'post', `/${id}/analyze`).expect(200)).body.data as Full
      ).analysis;
      expect(before.selectedTests).toBe(0);
      expect(before.files.every((f) => !f.covered)).toBe(true);
      const calls = t.llm.calls.length;

      const first = before.proposed[0].id;
      const after = (
        (await call(c, 'post', `/${id}/proposed/${first}/accept`).expect(200))
          .body.data as Full
      ).analysis;
      expect(t.llm.calls.length).toBe(calls);
      const made = after.proposed.find((p) => p.id === first)!.testCaseId!;
      const code = (
        await t
          .http()
          .get(`/projects/${c.projectId}/test-cases/${made}`)
          .set('Cookie', c.owner.cookie)
          .expect(200)
      ).body.data.code as string;
      // it checks its change, it is a test to run, the change's files have a test, the risk drops
      expect(after.changes[0].covered.map((x) => x.code)).toEqual([code]);
      expect(after.tests).toEqual([
        expect.objectContaining({ code, kind: 'direct' }),
      ]);
      expect(after.selectedTests).toBe(1);
      expect(after.totalTests).toBe(before.totalTests + 1);
      expect(after.files.every((f) => f.covered)).toBe(true);
      expect(after.factors.map((f) => f.label).join()).not.toMatch(
        /no matching test/,
      );
      expect(after.riskScore).toBeLessThan(before.riskScore);

      // a rejected proposal changes nothing else
      const second = before.proposed[1].id;
      const rejected = (
        (await call(c, 'post', `/${id}/proposed/${second}/reject`).expect(200))
          .body.data as Full
      ).analysis;
      expect(rejected.selectedTests).toBe(1);
    });

    async function hooked(c: Ctx) {
      const made = await t
        .http()
        .post(`${c.url}/webhook`)
        .set('Cookie', c.owner.cookie)
        .expect(201);
      const secret = (made.body.data as { secret: string }).secret;
      return (payload: object) => {
        const text = JSON.stringify(payload);
        return t
          .http()
          .post(`/webhooks/github/${c.projectId}`)
          .set('Content-Type', 'application/json')
          .set('X-GitHub-Event', 'pull_request')
          .set('X-Hub-Signature-256', signature(secret, Buffer.from(text)))
          .send(text);
      };
    }
    const event = (
      action: string,
      number: number,
      extra: { fork?: boolean; who?: string; draft?: boolean } = {},
    ) => ({
      action,
      pull_request: {
        number,
        title: `PR ${number}`,
        draft: extra.draft ?? false,
        author_association: extra.who ?? 'MEMBER',
        head: { repo: { full_name: extra.fork ? 'stranger/web' : 'acme/web' } },
      },
      repository: { full_name: 'acme/web' },
    });
    async function inbox(c: Ctx, want: number) {
      let items: { title: string; body: string; href: string | null }[] = [];
      for (let i = 0; i < 100 && items.length < want; i++) {
        await new Promise((r) => setTimeout(r, 50));
        items = (
          await t
            .http()
            .get(`/workspaces/${c.owner.workspaceId}/inbox`)
            .set('Cookie', c.owner.cookie)
            .expect(200)
        ).body.data.items as typeof items;
      }
      return items;
    }

    it('analyzes only pull requests of the team, and tells everyone what came out', async () => {
      const c = await setup();
      const send = await hooked(c);
      github.seen.length = 0;
      expect(
        (await send(event('opened', 7, { fork: true })).expect(202)).body.data,
      ).toEqual({ accepted: false, ignored: 'fork' });
      expect(
        (
          await send(
            event('opened', 7, { who: 'FIRST_TIME_CONTRIBUTOR' }),
          ).expect(202)
        ).body.data,
      ).toEqual({ accepted: false, ignored: 'outside_contributor' });
      expect(github.seen).toEqual([]);

      t.llm.queue.push(
        reply([{ changeId: 'C1', code: c.codes.qr, reason: 'QR' }]),
      );
      await send(event('opened', 7)).expect(202);
      const [told] = await inbox(c, 1);
      expect(told.title).toBe('A pull request was analyzed');
      expect(told.body).toMatch(
        /web #7 PR 7 · (low|medium|high) risk \d+\/100 · 1 of 5 tests to run/,
      );
      const id = await pullId(c, 7);
      expect(told.href).toBe(`/pull-requests?project=${c.projectId}&pr=${id}`);
      // only that pull request was read, not every open one
      expect(new Set(github.seen.filter((x) => x === 'acme/web'))).toEqual(
        new Set(['acme/web']),
      );
      expect(items(await call(c, 'get', '')).map((p) => p.number)).toEqual([7]);

      // a new commit with the same diff: the analysis moves to it, no new AI call
      const calls = t.llm.calls.length;
      github.pulls.get(7)!.headSha = 'sha-7-rebased';
      await send(event('synchronize', 7)).expect(202);
      await inbox(c, 2);
      expect(t.llm.calls.length).toBe(calls);
      const d = (await call(c, 'get', `/${id}`).expect(200)).body
        .data as Detail;
      expect(d.analysis!.outdated).toBe(false);

      // closed: saved at once, not analyzed
      github.pulls.get(7)!.state = 'merged';
      await send(event('closed', 7)).expect(202);
      let state = '';
      for (let i = 0; i < 50 && state !== 'merged'; i++) {
        await new Promise((r) => setTimeout(r, 50));
        state = (
          (await call(c, 'get', `/${id}`).expect(200)).body.data as Detail
        ).state;
      }
      expect(state).toBe('merged');
      expect(t.llm.calls.length).toBe(calls);
    });

    it('saves a draft without analyzing it, and analyzes it once it is ready for review', async () => {
      const c = await setup();
      const send = await hooked(c);
      github.pulls.get(7)!.draft = true;
      const calls = t.llm.calls.length;
      for (const action of ['opened', 'synchronize'])
        expect(
          (await send(event(action, 7, { draft: true })).expect(202)).body.data,
        ).toEqual({ accepted: false, ignored: 'draft' });
      // saved, marked as a draft, never analyzed
      let item: (Item & { draft?: boolean }) | undefined;
      for (let i = 0; i < 50 && !item; i++) {
        await new Promise((r) => setTimeout(r, 50));
        item = items(await call(c, 'get', '').expect(200)).find(
          (p) => p.number === 7,
        );
      }
      expect(item).toMatchObject({ draft: true, analysis: null });
      await new Promise((r) => setTimeout(r, 200));
      expect(t.llm.calls.length).toBe(calls);
      expect(await inbox(c, 0)).toEqual([]);

      // ready: analyzed by itself
      github.pulls.get(7)!.draft = false;
      t.llm.queue.push(
        reply([{ changeId: 'C1', code: c.codes.qr, reason: 'QR' }]),
      );
      expect(
        (await send(event('ready_for_review', 7)).expect(202)).body.data,
      ).toEqual({ accepted: true });
      const [told] = await inbox(c, 1);
      expect(told.title).toBe('A pull request was analyzed');
      const d = (await call(c, 'get', `/${item!.id}`).expect(200)).body
        .data as Detail & { draft: boolean };
      expect(d.draft).toBe(false);
      expect(d.analysis).not.toBeNull();

      // back to draft: saved, the next push costs nothing
      github.pulls.get(7)!.draft = true;
      const after = t.llm.calls.length;
      expect(
        (
          await send(event('converted_to_draft', 7, { draft: true })).expect(
            202,
          )
        ).body.data,
      ).toEqual({ accepted: false, ignored: 'draft' });
      await send(event('synchronize', 7, { draft: true })).expect(202);
      await new Promise((r) => setTimeout(r, 200));
      expect(t.llm.calls.length).toBe(after);
      // a person may still analyze a draft by hand
      t.llm.queue.push(reply([]));
      await call(c, 'post', `/${item!.id}/analyze`).expect(200);
    });

    it('tells when an automatic analysis fails', async () => {
      const c = await setup();
      const send = await hooked(c);
      await call(c, 'post', '/sync');
      const original = github.pullFiles.bind(github);
      github.pullFiles = () =>
        Promise.reject(new GithubRepoError('Server Error', 500));
      try {
        await send(event('synchronize', 9)).expect(202);
        const [told] = await inbox(c, 1);
        expect(told.title).toBe('A pull request could not be analyzed');
        expect(told.body).toContain('web #9');
        expect(told.href).toContain('&pr=');
      } finally {
        github.pullFiles = original;
      }
    });
  });
});
