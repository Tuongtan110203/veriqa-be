import { sql } from 'drizzle-orm';
import {
  GithubRepoClient,
  GithubRepoError,
  type Pull,
  type RepoRef,
} from '../src/modules/automation/github-repo-client';
import { GithubCiClient } from '../src/modules/executions/github-ci-client';
import { ExecutionErrors } from '../src/modules/executions/executions.errors';
import { TokenService } from '../src/modules/security/token.service';
import { createTestApp, type ErrorBody, TEST_PASSWORD } from './test-app';
import { sessionCookie } from './test-app';

class FakeRepo extends GithubRepoClient {
  readonly commits: { branch: string; path: string; content: string }[] = [];
  readonly branches: string[] = [];
  pulls: (Pull & { head: string; body: string })[] = [];
  fail: string | null = null;
  tokens: string[] = [];

  /** the default branch of the repository */
  files = new Map<string, string>();

  listFiles(r: RepoRef) {
    this.check(r);
    return Promise.resolve(
      [...this.files].map(([path, text]) => ({ path, size: text.length })),
    );
  }
  readFile(r: RepoRef, path: string) {
    this.check(r);
    return Promise.resolve(this.files.get(path) ?? null);
  }
  private check(r: RepoRef) {
    this.tokens.push(r.token);
    if (this.fail) throw new GithubRepoError(this.fail, 403);
  }
  branchSha(r: RepoRef) {
    this.check(r);
    return Promise.resolve('base-sha');
  }
  createBranch(r: RepoRef, branch: string) {
    this.check(r);
    this.branches.push(branch);
    return Promise.resolve();
  }
  commitFile(r: RepoRef, branch: string, path: string, content: string) {
    this.check(r);
    this.commits.push({ branch, path, content });
    return Promise.resolve(`sha-${this.commits.length}`);
  }
  openPull(r: RepoRef, pull: { head: string; body: string }) {
    this.check(r);
    const number = this.pulls.length + 1;
    const made = {
      number,
      url: `https://github.com/acme/web/pull/${number}`,
      state: 'open' as const,
      headSha: 'sha-1',
      author: 'veriqa-bot',
      head: pull.head,
      body: pull.body,
    };
    this.pulls.push(made);
    return Promise.resolve(made);
  }
  listOpenPulls(r: RepoRef) {
    this.check(r);
    return Promise.resolve(this.pulls.filter((p) => p.state === 'open'));
  }
  pullFiles(r: RepoRef) {
    this.check(r);
    return Promise.resolve([]);
  }
  setStatus = () => Promise.resolve();
  addComment(r: RepoRef) {
    this.check(r);
    return Promise.resolve('1');
  }
  updateComment(r: RepoRef) {
    this.check(r);
    return Promise.resolve();
  }
  getPull(r: RepoRef, number: number) {
    this.check(r);
    return Promise.resolve(this.pulls[number - 1]);
  }
}

const codeFor = (caseCode: string) =>
  `import { test, expect } from '@playwright/test';\r\ntest('Log out @${caseCode}', async ({ page }) => {\r\n  await page.goto('/');\r\n});\r\n`;
const CODE = codeFor('PAY100000');

/** Only the workflow dispatch of the CI client is used by "Run". */
const dispatched: { ref: string; inputs?: Record<string, string> }[] = [];
let dispatchError: Error | null = null;
/** The workflow of the repository does not declare the input `spec`. */
let specInputMissing = false;
const ci = {
  dispatchWorkflow: (o: { ref: string; inputs?: Record<string, string> }) => {
    if (dispatchError) return Promise.reject(dispatchError);
    if (specInputMissing && o.inputs?.spec)
      return Promise.reject(
        ExecutionErrors.githubError('Unexpected inputs provided: ["spec"]'),
      );
    dispatched.push({ ref: o.ref, inputs: o.inputs });
    return Promise.resolve();
  },
};

describe('Automation scripts (e2e)', () => {
  const github = new FakeRepo();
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
    github.commits.length = 0;
    github.branches.length = 0;
    github.pulls = [];
    github.files.clear();
    dispatched.length = 0;
    dispatchError = null;
    specInputMissing = false;
    github.fail = null;
  });

  const reply = (
    code = CODE,
    notes = ['Check the logout label'],
    extra: object = {},
  ) => ({
    json: { code, notes, ...extra },
    model: 'claude-opus-5-5',
    inputTokens: 100,
    outputTokens: 200,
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
    const addCase = async (title: string) => {
      const res = await t
        .http()
        .post(`/projects/${projectId}/test-cases`)
        .set('Cookie', owner.cookie)
        .send({
          title,
          preconditions: 'Signed in',
          steps: [{ action: 'Click Logout', expected: 'Login page shows' }],
        })
        .expect(201);
      return res.body.data as { id: string; code: string };
    };
    const first = await addCase('Đăng xuất khỏi hệ thống');
    const url = `/projects/${projectId}/scripts`;
    return {
      owner,
      projectId,
      caseId: first.id,
      caseCode: first.code,
      /** the file a script for this case gets */
      specPath: `tests/${first.code.toLowerCase()}-dang-xuat-khoi-he-thong.spec.ts`,
      addCase: async (title: string) => (await addCase(title)).id,
      url,
    };
  }
  type Ctx = Awaited<ReturnType<typeof setup>>;

  async function invite(c: Ctx, email: string, role: string) {
    await t
      .http()
      .post(`/workspaces/${c.owner.workspaceId}/invitations`)
      .set('Cookie', c.owner.cookie)
      .send({ email, role })
      .expect(201);
    const res = await t
      .http()
      .post('/auth/register')
      .send({
        name: role,
        email,
        password: TEST_PASSWORD,
        invitationToken: t.mailer.lastLinkToken(email),
      })
      .expect(201);
    return sessionCookie(res);
  }

  /** Starts a generation and waits for the background job. */
  async function generate(c: Ctx, body: object = { caseIds: [c.caseId] }) {
    const res = await t
      .http()
      .post(`${c.url}/generate`)
      .set('Cookie', c.owner.cookie)
      .send(body)
      .expect(202);
    for (let i = 0; i < 400; i++) {
      const job = await t
        .http()
        .get(`${c.url}/jobs/${res.body.data.jobId as string}`)
        .set('Cookie', c.owner.cookie)
        .expect(200);
      const data = job.body.data as {
        status: string;
        error: string | null;
        scriptId: string | null;
      };
      if (data.status === 'succeeded' || data.status === 'failed') return data;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error('job did not finish');
  }

  async function connectRepo(c: Ctx) {
    const token = t.app.get(TokenService).encrypt('ghp_secret_token');
    await t.db.execute(sql`
      insert into project_ci_connections (project_id, repo_owner, repo_name, default_branch, token_encrypted, token_last4)
      values (${c.projectId}, 'acme', 'web', 'main', ${token}, 'oken')`);
  }

  it('generates a script, tags are checked, and edits need approval again', async () => {
    const c = await setup();
    t.llm.queue.push(reply(codeFor(c.caseCode)));
    const job = await generate(c, {
      caseIds: [c.caseId],
      hints: 'Logout is in the user menu',
    });
    expect(job.status).toBe('succeeded');
    const prompt = t.llm.calls[0].user;
    expect(prompt).toContain(`code="${c.caseCode}"`);
    expect(prompt).toContain('Click Logout → expected: Login page shows');
    expect(prompt).toContain('Logout is in the user menu');

    const url = `${c.url}/${job.scriptId!}`;
    const made = await t.http().get(url).set('Cookie', c.owner.cookie);
    expect(made.body.data).toMatchObject({
      path: c.specPath,
      status: 'ai_generated',
      lineCount: 5,
      notes: ['Check the logout label'],
      testCases: [{ id: c.caseId, code: c.caseCode }],
      pullRequest: null,
    });
    expect(made.body.data.content).not.toContain('\r');

    const approved = await t
      .http()
      .post(`${url}/approve`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(approved.body.data.status).toBe('approved');
    const patch = (body: object) =>
      t.http().patch(url).set('Cookie', c.owner.cookie).send(body);
    // saving the same code keeps the approval
    const same = await patch({
      content: approved.body.data.content as string,
    }).expect(200);
    expect(same.body.data.status).toBe('approved');
    const edited = await patch({ content: '// changed\ntest()' }).expect(200);
    expect(edited.body.data).toMatchObject({
      status: 'draft',
      approvedAt: null,
    });
    for (const path of [
      '.github/workflows/ci.yml',
      '../x.spec.ts',
      '/abs.spec.ts',
      'tests/.hidden.spec.ts',
      'src/index.ts',
      'playwright.config.ts',
      'a//b.spec.ts',
    ])
      await patch({ path }).expect(400);
    await patch({ content: '' }).expect(400);
    await patch({ content: null }).expect(400);

    // same case again: a second file, not an overwrite; a taken path is refused before the AI is called
    t.llm.queue.push(reply('test("no tag here", async () => {});', []));
    const again = await generate(c);
    const second = await t
      .http()
      .get(`${c.url}/${again.scriptId!}`)
      .set('Cookie', c.owner.cookie);
    expect(second.body.data.path).toBe(
      c.specPath.replace('.spec.ts', '-2.spec.ts'),
    );
    expect(second.body.data.notes[0]).toContain(`@${c.caseCode}`);
    const calls = t.llm.calls.length;
    const taken = await t
      .http()
      .post(`${c.url}/generate`)
      .set('Cookie', c.owner.cookie)
      .send({ caseIds: [c.caseId], path: second.body.data.path })
      .expect(409);
    expect((taken.body as ErrorBody).error.code).toBe('SCRIPT_PATH_TAKEN');
    expect(t.llm.calls).toHaveLength(calls);
    await patch({ path: second.body.data.path as string }).expect(409);

    const list = await t.http().get(c.url).set('Cookie', c.owner.cookie);
    expect(list.body.data).toHaveLength(2);
    expect(list.body.data[0].content).toBeUndefined();
    await t.http().delete(url).set('Cookie', c.owner.cookie).expect(204);
    await t.http().get(url).set('Cookie', c.owner.cookie).expect(404);
  });

  it('validates the request and reports a failed generation', async () => {
    const c = await setup();
    const post = (body: object) =>
      t
        .http()
        .post(`${c.url}/generate`)
        .set('Cookie', c.owner.cookie)
        .send(body);
    await post({ caseIds: [] }).expect(400);
    await post({ caseIds: [c.caseId, c.caseId] }).expect(400);
    await post({ caseIds: ['x'] }).expect(400);
    await post({
      caseIds: Array.from(
        { length: 11 },
        (_, i) => `00000000-0000-4000-8000-0000000000${10 + i}`,
      ),
    }).expect(400);
    await post({ caseIds: [c.owner.userId] }).expect(404);
    await post({ caseIds: [c.caseId], hints: 'x'.repeat(8001) }).expect(400);

    t.llm.queue.push({
      json: { code: 'short' },
      model: 'm',
      inputTokens: 1,
      outputTokens: 1,
    });
    const bad = await generate(c);
    expect(bad).toMatchObject({ status: 'failed', scriptId: null });
    expect(bad.error).toContain('expected shape');
    await t
      .http()
      .get(`${c.url}/jobs/not-a-job`)
      .set('Cookie', c.owner.cookie)
      .expect(404);
  });

  it('opens one pull request per script and keeps adding to it', async () => {
    const c = await setup();
    t.llm.queue.push(reply());
    const { scriptId } = await generate(c);
    const url = `${c.url}/${scriptId!}`;
    const pr = () =>
      t.http().post(`${url}/pull-request`).set('Cookie', c.owner.cookie);
    const code = async (status: number) =>
      ((await pr().expect(status)).body as ErrorBody).error.code;

    expect(await code(409)).toBe('SCRIPT_NOT_APPROVED');
    await t.http().post(`${url}/approve`).set('Cookie', c.owner.cookie);
    expect(await code(409)).toBe('SCRIPT_REPO_NOT_CONNECTED');
    await connectRepo(c);
    github.fail = 'Resource not accessible by personal access token';
    const refused = await pr().expect(502);
    expect((refused.body as ErrorBody).error.message).toContain(
      'Resource not accessible',
    );
    github.fail = null;

    const opened = await pr().expect(200);
    expect(opened.body.data.pullRequest).toMatchObject({
      repo: 'acme/web',
      number: 1,
      state: 'open',
    });
    expect(JSON.stringify(opened.body)).not.toContain('ghp_secret_token');
    expect(github.tokens).toContain('ghp_secret_token');
    expect(github.branches).toHaveLength(1);
    expect(github.branches[0]).toMatch(
      new RegExp(`^veriqa/${c.caseCode.toLowerCase()}-`),
    );
    expect(github.commits[0]).toMatchObject({
      branch: github.branches[0],
      path: c.specPath,
    });
    expect(github.pulls[0].body).toContain('Check the logout label');

    // still open: another commit on the same branch
    await pr().expect(200);
    expect(github.pulls).toHaveLength(1);
    expect(github.commits).toHaveLength(2);
    expect(github.commits[1].branch).toBe(github.branches[0]);

    // merged on GitHub: the next one is a new branch and pull request
    github.pulls[0].state = 'merged';
    const next = await pr().expect(200);
    expect(next.body.data.pullRequest.number).toBe(2);
    expect(github.branches).toHaveLength(2);
  });

  const LOGIN_PAGE =
    'export class LoginPage {\n  constructor(private page) {}\n}\n';
  const REPO: Record<string, string> = {
    'e2e/playwright.config.ts':
      "export default { testDir: './specs', use: { baseURL: 'x' } };",
    'e2e/package.json': '{ "devDependencies": { "@playwright/test": "1" } }',
    'e2e/tsconfig.json':
      '{ "compilerOptions": { "paths": { "@pages/*": ["pages/*"] } } }',
    'e2e/pages/login.page.ts': LOGIN_PAGE,
    'e2e/fixtures/users.ts':
      "export const admin = { password: 'S3cretValue!' };\n",
    'e2e/specs/login.spec.ts':
      "import { LoginPage } from '@pages/login.page';\nimport { admin } from '../fixtures/users';\n",
    'e2e/.auth/state.json': '{ "cookie": "s" }',
    'e2e/.env': 'PASSWORD=hunter22',
    'src/server.ts': 'export const app = 1;',
    'node_modules/x/pages/a.ts': 'x',
  };

  it('follows the repository: reads it safely, extends page objects, never overwrites', async () => {
    const c = await setup();
    await connectRepo(c);
    for (const [path, text] of Object.entries(REPO))
      github.files.set(path, text);

    const info = await t
      .http()
      .get(`${c.url}/repo`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(info.body.data).toMatchObject({
      connected: true,
      repo: 'acme/web',
      testDir: 'e2e/specs',
      specs: 1,
      supportFiles: 2,
    });

    const newPage = 'export class MenuPage {}\n';
    const bigger = LOGIN_PAGE + '// logout()\n';
    t.llm.queue.push(
      reply(CODE, [], {
        path: 'e2e/specs/logout.spec.ts',
        files: [
          { path: 'e2e/pages/login.page.ts', content: bigger },
          { path: 'e2e/pages/menu.page.ts', content: newPage },
          // none of these may be written
          { path: 'src/server.ts', content: 'steal()' },
          { path: 'e2e/playwright.config.ts', content: 'evil' },
          { path: '.github/workflows/x.ts', content: 'evil' },
          { path: 'e2e/pages/../../src/helpers/a.ts', content: 'evil' },
          { path: 'e2e/fixtures/users.ts', content: 'rewritten' },
        ],
      }),
    );
    const job = await generate(c);
    expect(job.status).toBe('succeeded');

    const prompt = t.llm.calls[0].user;
    expect(prompt).toContain('test_dir="e2e/specs"');
    expect(prompt).toContain('<file path="e2e/pages/login.page.ts"');
    // a file with a redacted secret is shown, but the secret is not and it cannot be rewritten
    expect(prompt).toContain('path="e2e/fixtures/users.ts" editable="false"');
    for (const secret of ['S3cretValue!', 'hunter22', '"cookie"', 'app = 1'])
      expect(prompt).not.toContain(secret);

    const url = `${c.url}/${job.scriptId!}`;
    const made = await t.http().get(url).set('Cookie', c.owner.cookie);
    expect(made.body.data.path).toBe('e2e/specs/logout.spec.ts');
    expect(made.body.data.files).toEqual([
      { path: 'e2e/pages/login.page.ts', content: bigger, isNew: false },
      { path: 'e2e/pages/menu.page.ts', content: newPage, isNew: true },
    ]);
    expect(made.body.data.contextFiles).toContain('e2e/specs/login.spec.ts');
    expect(made.body.data.sentHash).toBeUndefined();
    expect(
      (made.body.data.notes as string[]).filter((n) => n.includes('left out')),
    ).toHaveLength(5);

    const approve = () =>
      t.http().post(`${url}/approve`).set('Cookie', c.owner.cookie);
    const pr = () =>
      t.http().post(`${url}/pull-request`).set('Cookie', c.owner.cookie);

    // someone changed the page object meanwhile: nothing is pushed
    await approve().expect(200);
    github.files.set('e2e/pages/login.page.ts', 'export class Changed {}');
    const stale = await pr().expect(409);
    expect((stale.body as ErrorBody).error.code).toBe('SCRIPT_REPO_CHANGED');
    expect(github.branches).toHaveLength(0);
    github.files.set('e2e/pages/login.page.ts', LOGIN_PAGE);

    await pr().expect(200);
    expect(github.commits.map((x) => x.path)).toEqual([
      'e2e/specs/logout.spec.ts',
      'e2e/pages/login.page.ts',
      'e2e/pages/menu.page.ts',
    ]);
    expect(github.pulls[0].body).toContain('e2e/pages/menu.page.ts (new)');

    // merged, then edited in Veriqa: the next pull request is allowed
    github.pulls[0].state = 'merged';
    for (const x of github.commits) github.files.set(x.path, x.content);
    const patched = await t
      .http()
      .patch(url)
      .set('Cookie', c.owner.cookie)
      .send({
        files: [
          { path: 'e2e/pages/login.page.ts', content: bigger + '// more\n' },
          { path: 'src/server.ts', content: 'steal()' },
        ],
      })
      .expect(200);
    // support files can be edited or dropped, never added
    expect(patched.body.data.status).toBe('draft');
    expect(patched.body.data.files).toHaveLength(1);
    await approve().expect(200);
    await pr().expect(200);
    expect(github.pulls).toHaveLength(2);
  });

  it('never replaces an existing spec, and works without the repository', async () => {
    const c = await setup();
    const generateBody = { caseIds: [c.caseId], useRepo: true };
    const refused = await t
      .http()
      .post(`${c.url}/generate`)
      .set('Cookie', c.owner.cookie)
      .send(generateBody)
      .expect(409);
    expect((refused.body as ErrorBody).error.code).toBe(
      'SCRIPT_REPO_NOT_CONNECTED',
    );
    await connectRepo(c);
    github.files.set('tests/a.spec.ts', 'old');

    github.fail = 'Bad credentials';
    await t
      .http()
      .post(`${c.url}/generate`)
      .set('Cookie', c.owner.cookie)
      .send(generateBody)
      .expect(502);
    expect(t.llm.calls).toHaveLength(0);
    github.fail = null;

    t.llm.queue.push(reply(CODE, [], { path: 'tests/a.spec.ts' }));
    const taken = await generate(c);
    const first = await t
      .http()
      .get(`${c.url}/${taken.scriptId!}`)
      .set('Cookie', c.owner.cookie);
    expect(first.body.data.path).toBe('tests/a-2.spec.ts');

    t.llm.queue.push(reply());
    const plain = await generate(c, { caseIds: [c.caseId], useRepo: false });
    expect(plain.status).toBe('succeeded');
    expect(t.llm.calls[1].user).not.toContain('<repository');
  });

  it('runs one spec on CI, on the PR branch and then on main, and learns about the merge', async () => {
    const c = await setup();
    t.llm.queue.push(reply());
    const { scriptId } = await generate(c);
    const url = `${c.url}/${scriptId!}`;
    const post = (action: string) =>
      t.http().post(`${url}/${action}`).set('Cookie', c.owner.cookie);
    const code = async (action: string) =>
      ((await post(action).expect(409)).body as ErrorBody).error.code;

    expect(await code('run')).toBe('SCRIPT_REPO_NOT_CONNECTED');
    await connectRepo(c);
    expect(await code('run')).toBe('SCRIPT_NOT_IN_REPO');

    await post('approve').expect(200);
    await post('pull-request').expect(200);
    const started = await post('run').expect(200);
    expect(dispatched[0]).toEqual({
      ref: github.branches[0],
      inputs: { spec: c.specPath },
    });
    expect(started.body.data.lastRun).toMatchObject({
      status: 'queued',
      passed: 0,
      failed: 0,
    });

    // merged on GitHub: sync records it and the case counts as automated
    const automated = async () => {
      const res = await t
        .http()
        .get(`/projects/${c.projectId}/test-cases/${c.caseId}`)
        .set('Cookie', c.owner.cookie);
      return res.body.data.automated as boolean;
    };
    await post('sync').expect(200);
    expect(await automated()).toBe(false);
    github.pulls[0].state = 'merged';
    const synced = await post('sync').expect(200);
    expect(synced.body.data.pullRequest.state).toBe('merged');
    expect(await automated()).toBe(true);

    github.files.set(c.specPath, CODE);
    await post('run').expect(200);
    expect(dispatched[1].ref).toBe('main');

    // a workflow without the input is started again without it: it runs its own default tests
    specInputMissing = true;
    await post('run').expect(200);
    expect(dispatched).toHaveLength(3);
    expect(dispatched[2].ref).toBe('main');
    expect(dispatched[2].inputs?.spec).toBeUndefined();
    dispatchError = ExecutionErrors.githubError('Workflow does not exist');
    await post('run').expect(502);
  });

  it('applies the role matrix and keeps workspaces apart', async () => {
    const c = await setup();
    t.llm.queue.push(reply());
    const { scriptId } = await generate(c);
    const url = `${c.url}/${scriptId!}`;
    const viewer = await invite(c, 'view@veriqa.test', 'viewer');
    const outsider = await t.signUp('Eve', 'eve@veriqa.test');

    await t.http().get(url).expect(401);
    await t.http().get(url).set('Cookie', viewer).expect(200);
    await t.http().get(c.url).set('Cookie', viewer).expect(200);
    await t
      .http()
      .post(`${c.url}/generate`)
      .set('Cookie', viewer)
      .send({ caseIds: [c.caseId] })
      .expect(403);
    await t.http().patch(url).set('Cookie', viewer).send({}).expect(403);
    await t.http().post(`${url}/approve`).set('Cookie', viewer).expect(403);
    await t
      .http()
      .post(`${url}/pull-request`)
      .set('Cookie', viewer)
      .expect(403);
    await t.http().delete(url).set('Cookie', viewer).expect(403);
    await t.http().get(`${c.url}/repo`).set('Cookie', viewer).expect(403);
    await t.http().post(`${url}/run`).set('Cookie', viewer).expect(403);
    await t.http().post(`${url}/sync`).set('Cookie', viewer).expect(403);
    await t.http().get(url).set('Cookie', outsider.cookie).expect(404);

    // ids from this project are not reachable through another project's route
    const other = await t
      .http()
      .post(`/workspaces/${outsider.workspaceId}/projects`)
      .set('Cookie', outsider.cookie)
      .send({ key: 'EVL', name: 'Evil' })
      .expect(201);
    const theirs = `/projects/${other.body.data.id as string}/scripts`;
    await t
      .http()
      .get(`${theirs}/${scriptId!}`)
      .set('Cookie', outsider.cookie)
      .expect(404);
    await t
      .http()
      .post(`${theirs}/generate`)
      .set('Cookie', outsider.cookie)
      .send({ caseIds: [c.caseId] })
      .expect(404);
  });
});
