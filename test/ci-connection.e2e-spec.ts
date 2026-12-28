import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { DB, type Database } from '../src/db/database.module';
import { LlmClient } from '../src/modules/ai/llm-client';
import {
  FetchGithubCiClient,
  type GithubBranch,
  GithubCiClient,
  type GithubRepo,
  type GithubViewer,
  type GithubWorkflow,
  type GithubWorkflowRun,
} from '../src/modules/executions/github-ci-client';
import { Mailer } from '../src/modules/mail/mailer';
import {
  CapturingMailer,
  type ErrorBody,
  ScriptedLlm,
  sessionCookie,
  TEST_PASSWORD,
  emptyTables,
} from './test-app';

class FakeGithubCiClient extends GithubCiClient {
  readonly dispatches: Array<{
    repoOwner: string;
    repoName: string;
    workflowId: string;
    ref: string;
  }> = [];

  workflows: GithubWorkflow[] = [
    {
      id: 1001,
      name: 'Playwright Tests',
      path: '.github/workflows/playwright.yml',
      state: 'active',
    },
  ];

  runs: GithubWorkflowRun[] = [
    {
      id: 9001,
      runNumber: 42,
      name: 'Playwright Tests',
      status: 'completed',
      conclusion: 'success',
      branch: 'main',
      commitSha: 'abc1234',
      url: 'https://github.com/acme/web/actions/runs/9001',
      createdAt: '2026-12-10T10:00:00Z',
      updatedAt: '2026-12-10T10:02:00Z',
    },
  ];

  viewer: GithubViewer = {
    login: 'acme-bot',
    name: 'Acme Bot',
    avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
  };

  repos: GithubRepo[] = [
    {
      id: 501,
      name: 'web',
      fullName: 'acme/web',
      owner: 'acme',
      defaultBranch: 'main',
      private: false,
    },
  ];

  branches: GithubBranch[] = [{ name: 'main' }, { name: 'develop' }];

  getViewer(): Promise<GithubViewer> {
    return Promise.resolve(this.viewer);
  }

  listRepos(): Promise<GithubRepo[]> {
    return Promise.resolve(this.repos);
  }

  readonly branchTokens: string[] = [];

  listBranches(
    _owner: string,
    _repo: string,
    token: string,
  ): Promise<GithubBranch[]> {
    this.branchTokens.push(token);
    return Promise.resolve([...this.branches]);
  }

  exchangeOAuthCode(): Promise<string> {
    return Promise.resolve('gho_fake_oauth_token_9999');
  }

  listWorkflows(): Promise<GithubWorkflow[]> {
    return Promise.resolve(this.workflows);
  }

  dispatchWorkflow(opts: {
    repoOwner: string;
    repoName: string;
    workflowId: string;
    ref: string;
  }): Promise<void> {
    this.dispatches.push({
      repoOwner: opts.repoOwner,
      repoName: opts.repoName,
      workflowId: opts.workflowId,
      ref: opts.ref,
    });
    return Promise.resolve();
  }

  listRuns(): Promise<GithubWorkflowRun[]> {
    return Promise.resolve(this.runs);
  }

  files: Record<string, string> = {};
  readonly setupPulls: string[] = [];

  readFile(opts: { path: string; ref: string }): Promise<string | null> {
    return Promise.resolve(this.files[`${opts.ref}:${opts.path}`] ?? null);
  }

  createWorkflowPullRequest(opts: {
    repoOwner: string;
    repoName: string;
    baseBranch: string;
    workflowFile: string;
  }) {
    this.setupPulls.push(opts.workflowFile);
    return Promise.resolve({
      number: 1,
      url: `https://github.com/${opts.repoOwner}/${opts.repoName}/pull/1`,
      branch: 'veriqa/setup-workflow-test',
      path: `.github/workflows/${opts.workflowFile}`,
    });
  }
}

describe('GitHub CI Connection (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let mailer: CapturingMailer;
  let gh: FakeGithubCiClient;

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    mailer = new CapturingMailer();
    gh = new FakeGithubCiClient();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Mailer)
      .useValue(mailer)
      .overrideProvider(LlmClient)
      .useValue(new ScriptedLlm())
      .overrideProvider(GithubCiClient)
      .useValue(gh)
      .compile();

    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    db = app.get<Database>(DB);
    if (!/veriqa_test/.test(process.env.DATABASE_URL ?? '')) {
      throw new Error(
        'e2e tests must run against the veriqa_test database (see .env.test)',
      );
    }
  });

  beforeEach(async () => {
    mailer.sent.length = 0;
    gh.dispatches.length = 0;
    await emptyTables(db);
  });

  afterAll(async () => {
    await app.close();
  });

  async function signUp(name: string, email: string) {
    await http()
      .post('/auth/register')
      .send({ name, email, workspace: `${name} WS`, password: TEST_PASSWORD })
      .expect(201);
    const v = await http()
      .post('/auth/verify-email')
      .send({ email, code: mailer.lastCode(email) })
      .expect(200);
    const cookie = sessionCookie(v);
    const me = await http().get('/me').set('Cookie', cookie).expect(200);
    return {
      cookie,
      workspaceId: me.body.data.workspaces[0].id as string,
    };
  }

  it('connects GitHub repo, lists workflows/runs, triggers workflow, and enforces roles', async () => {
    const owner = await signUp('Owner', 'owner@veriqa.test');
    const proj = await http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'WEB', name: 'Web App', defaultEnvironment: 'staging' })
      .expect(201);
    const projectId = proj.body.data.id as string;

    // Not connected initially -> null on GET, 404 on trigger
    const empty = await http()
      .get(`/projects/${projectId}/ci-connection`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(empty.body.data).toBeNull();

    const notConn = await http()
      .post(`/projects/${projectId}/ci-connection/trigger`)
      .set('Cookie', owner.cookie)
      .send({})
      .expect(404);
    expect((notConn.body as ErrorBody).error.code).toBe('CI_NOT_CONNECTED');

    const noBranches = await http()
      .get(`/projects/${projectId}/ci-connection/branches`)
      .set('Cookie', owner.cookie)
      .expect(404);
    expect((noBranches.body as ErrorBody).error.code).toBe('CI_NOT_CONNECTED');

    // Connecting without token on first connect -> 400 CI_TOKEN_REQUIRED
    const noTok = await http()
      .put(`/projects/${projectId}/ci-connection`)
      .set('Cookie', owner.cookie)
      .send({ repoOwner: 'acme', repoName: 'web' })
      .expect(400);
    expect((noTok.body as ErrorBody).error.code).toBe('CI_TOKEN_REQUIRED');

    // Connect GitHub repo
    const putRes = await http()
      .put(`/projects/${projectId}/ci-connection`)
      .set('Cookie', owner.cookie)
      .send({
        repoOwner: 'acme',
        repoName: 'web',
        workflowId: 'playwright.yml',
        defaultBranch: 'main',
        githubToken: 'github_pat_secret_1234',
      })
      .expect(200);

    expect(putRes.body.data.connection.repoOwner).toBe('acme');
    expect(putRes.body.data.connection.tokenLast4).toBe('1234');
    expect(putRes.body.data.connection.tokenEncrypted).toBeUndefined();
    expect(putRes.body.data.workflows).toHaveLength(1);

    // Update branch without re-sending token (keeps encrypted token)
    const updRes = await http()
      .put(`/projects/${projectId}/ci-connection`)
      .set('Cookie', owner.cookie)
      .send({
        repoOwner: 'acme',
        repoName: 'web',
        defaultBranch: 'develop',
      })
      .expect(200);
    expect(updRes.body.data.connection.defaultBranch).toBe('develop');
    expect(updRes.body.data.connection.tokenLast4).toBe('1234');

    // Invite a member -> can trigger & view runs, cannot edit/delete connection
    await http()
      .post(`/workspaces/${owner.workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .send({ email: 'member@veriqa.test', role: 'member' })
      .expect(201);
    const inv = mailer.lastLinkToken('member@veriqa.test');
    const regM = await http()
      .post('/auth/register')
      .send({
        name: 'Member',
        email: 'member@veriqa.test',
        password: TEST_PASSWORD,
        invitationToken: inv,
      })
      .expect(201);
    const memberCookie = sessionCookie(regM);

    await http()
      .put(`/projects/${projectId}/ci-connection`)
      .set('Cookie', memberCookie)
      .send({ repoOwner: 'acme', repoName: 'web' })
      .expect(403);

    const runsRes = await http()
      .get(`/projects/${projectId}/ci-connection/runs`)
      .set('Cookie', memberCookie)
      .expect(200);
    expect(runsRes.body.data[0].runNumber).toBe(42);

    // a member picks a branch: the default one comes first, read with the project's own token
    const branches = await http()
      .get(`/projects/${projectId}/ci-connection/branches`)
      .set('Cookie', memberCookie)
      .expect(200);
    expect(branches.body.data).toEqual([{ name: 'develop' }, { name: 'main' }]);
    expect(gh.branchTokens.at(-1)).toBe('github_pat_secret_1234');

    const outsider = await signUp('Outsider', 'outsider@veriqa.test');
    await http()
      .get(`/projects/${projectId}/ci-connection/branches`)
      .set('Cookie', outsider.cookie)
      .expect(404);

    const trigRes = await http()
      .post(`/projects/${projectId}/ci-connection/trigger`)
      .set('Cookie', memberCookie)
      .send({})
      .expect(200);
    expect(trigRes.body.data.triggered).toBe(true);
    expect(trigRes.body.data.branch).toBe('develop');
    expect(gh.dispatches).toHaveLength(1);

    // Disconnect
    await http()
      .delete(`/projects/${projectId}/ci-connection`)
      .set('Cookie', owner.cookie)
      .expect(204);
  });

  it('reads every page of branches, up to a limit', async () => {
    const asked: string[] = [];
    let total = 0;
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation((u) => {
      const url = new URL(u as string);
      asked.push(url.pathname + url.search);
      const from = (Number(url.searchParams.get('page')) - 1) * 100;
      const size = Math.max(0, Math.min(100, total - from));
      return Promise.resolve(
        Response.json(
          Array.from({ length: size }, (_, i) => ({ name: `b${from + i}` })),
        ),
      );
    });
    try {
      for (const [n, pages] of [
        [0, 1],
        [99, 1],
        [100, 2],
        [147, 2],
        [900, 5],
      ]) {
        total = n;
        asked.length = 0;
        const list = await new FetchGithubCiClient().listBranches(
          'acme',
          'web',
          'token',
        );
        expect(new Set(list.map((b) => b.name)).size).toBe(Math.min(n, 500));
        expect(asked).toHaveLength(pages);
      }
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('sets up a workflow only when the repository has none', async () => {
    const owner = await signUp('Setup', 'setup@veriqa.test');
    const proj = await http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'SET', name: 'Setup' })
      .expect(201);
    const base = `/projects/${proj.body.data.id}/ci-connection`;
    await http()
      .put(base)
      .set('Cookie', owner.cookie)
      .send({
        repoOwner: 'acme',
        repoName: 'web',
        workflowId: 'playwright.yml',
        defaultBranch: 'main',
        githubToken: 'github_pat_secret_1234',
      })
      .expect(200);
    const setup = () =>
      http().post(`${base}/setup-workflow`).set('Cookie', owner.cookie);

    const opened = await setup().expect(200);
    expect(opened.body.data).toMatchObject({ number: 1 });
    expect(gh.setupPulls).toEqual(['playwright.yml']);

    const path = '.github/workflows/playwright.yml';
    gh.files = { [`main:${path}`]: 'on: push\njobs: {}\n' };
    try {
      const refused = await setup().expect(409);
      const { error } = refused.body as ErrorBody;
      expect(error.code).toBe('WORKFLOW_EXISTS');
      expect(error.details).toMatchObject({
        path,
        missing: [{ part: 'inputs' }, { part: 'command' }, { part: 'secrets' }],
      });
      expect(gh.setupPulls).toHaveLength(1);
    } finally {
      gh.files = {};
    }
  });

  it('closes runs whose GitHub run ended without the reporter', async () => {
    const owner = await signUp('Sync', 'sync@veriqa.test');
    const proj = await http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'SYN', name: 'Sync', defaultEnvironment: 'staging' })
      .expect(201);
    const base = `/projects/${proj.body.data.id}`;
    await http()
      .put(`${base}/ci-connection`)
      .set('Cookie', owner.cookie)
      .send({
        repoOwner: 'acme',
        repoName: 'web',
        githubToken: 'github_pat_secret_1234',
      })
      .expect(200);
    const trigger = async () => {
      const res = await http()
        .post(`${base}/ci-connection/trigger`)
        .set('Cookie', owner.cookie)
        .send({})
        .expect(200);
      return res.body.data.runId as string;
    };
    const sync = () =>
      http()
        .get(`${base}/ci-connection/runs`)
        .set('Cookie', owner.cookie)
        .expect(200);
    const run = async (id: string) =>
      (
        await http()
          .get(`${base}/runs/${id}`)
          .set('Cookie', owner.cookie)
          .expect(200)
      ).body.data as { status: string; ciUrl: string; finishedAt: string };
    const github = (over: Partial<GithubWorkflowRun>): GithubWorkflowRun => ({
      ...before[0],
      event: 'workflow_dispatch',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...over,
    });
    const before = gh.runs;
    try {
      const id = await trigger();
      const mine = { id: 77, url: 'https://github.com/acme/web/runs/77' };
      gh.runs = [
        github({ ...mine, status: 'in_progress', conclusion: null }),
        ...before,
      ];
      await sync();
      expect((await run(id)).status).toBe('queued');

      gh.runs = [github({ ...mine, conclusion: 'cancelled' }), ...before];
      await sync();
      expect(await run(id)).toMatchObject({
        status: 'cancelled',
        ciUrl: mine.url,
      });

      // that GitHub run is spoken for: a new request does not end with it
      const next = await trigger();
      await sync();
      expect((await run(next)).status).toBe('queued');

      gh.runs = [
        github({
          id: 78,
          url: 'https://github.com/acme/web/runs/78',
          conclusion: 'failure',
        }),
        ...gh.runs,
      ];
      await sync();
      expect((await run(next)).status).toBe('failed');
      expect((await run(id)).status).toBe('cancelled');
    } finally {
      gh.runs = before;
    }
  });

  it('is the tests repository only: code repositories are project services now', async () => {
    const owner = await signUp('Owner', 'owner@veriqa.test');
    const proj = await http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'SRC', name: 'Source repo' })
      .expect(201);
    const projectId = proj.body.data.id as string;
    const put = (body: object) =>
      http()
        .put(`/projects/${projectId}/ci-connection`)
        .set('Cookie', owner.cookie)
        .send({ repoOwner: 'acme', repoName: 'shop-tests', ...body });

    const first = await put({ githubToken: 'github_pat_tests_1111' }).expect(
      200,
    );
    expect(Object.keys(first.body.data.connection as object)).not.toContain(
      'sourceRepoOwner',
    );
    // the old field is refused like any unknown one
    const bad = await put({
      source: { repoOwner: 'acme', repoName: 'shop-app' },
    }).expect(400);
    expect((bad.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
  });

  it('connects workspace GitHub account, lists repos/workflows/branches, and links project without per-project token', async () => {
    const owner = await signUp('Owner2', 'owner2@veriqa.test');
    const proj = await http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'APP', name: 'App Repo', defaultEnvironment: 'staging' })
      .expect(201);
    const projectId = proj.body.data.id as string;

    // Initial workspace status is disconnected
    const initStatus = await http()
      .get(`/workspaces/${owner.workspaceId}/github`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(initStatus.body.data.connected).toBe(false);

    // Connect workspace GitHub with token
    const connStatus = await http()
      .post(`/workspaces/${owner.workspaceId}/github/token`)
      .set('Cookie', owner.cookie)
      .send({ token: 'ghp_workspace_secret_5678' })
      .expect(201);
    expect(connStatus.body.data.connected).toBe(true);
    expect(connStatus.body.data.connection.githubLogin).toBe('acme-bot');
    expect(connStatus.body.data.connection.tokenLast4).toBe('5678');

    // Discover repos, workflows, branches
    const reposRes = await http()
      .get(`/workspaces/${owner.workspaceId}/github/repos`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(reposRes.body.data[0].fullName).toBe('acme/web');

    const wfRes = await http()
      .get(`/workspaces/${owner.workspaceId}/github/repos/acme/web/workflows`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(wfRes.body.data[0].path).toBe('.github/workflows/playwright.yml');

    const brRes = await http()
      .get(`/workspaces/${owner.workspaceId}/github/repos/acme/web/branches`)
      .set('Cookie', owner.cookie)
      .expect(200);
    const branchNames = (brRes.body.data as Array<{ name: string }>).map(
      (b) => b.name,
    );
    expect(branchNames).toEqual(['main', 'develop']);

    // Link project CI WITHOUT sending githubToken (inherits workspace GitHub token)
    const linkRes = await http()
      .put(`/projects/${projectId}/ci-connection`)
      .set('Cookie', owner.cookie)
      .send({
        repoOwner: 'acme',
        repoName: 'web',
        workflowId: 'playwright.yml',
        defaultBranch: 'main',
      })
      .expect(200);
    expect(linkRes.body.data.connection.repoOwner).toBe('acme');

    // GET connection enriches tokenLast4 from workspace GitHub connection
    const getConn = await http()
      .get(`/projects/${projectId}/ci-connection`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(getConn.body.data.tokenLast4).toBe('5678');

    // Trigger works using inherited workspace token
    const trigRes = await http()
      .post(`/projects/${projectId}/ci-connection/trigger`)
      .set('Cookie', owner.cookie)
      .send({})
      .expect(200);
    expect(trigRes.body.data.triggered).toBe(true);
    expect(gh.dispatches).toHaveLength(1);

    // Disconnect workspace GitHub -> project without override token reports CI_TOKEN_REQUIRED
    await http()
      .delete(`/workspaces/${owner.workspaceId}/github`)
      .set('Cookie', owner.cookie)
      .expect(204);

    const noWs = await http()
      .post(`/projects/${projectId}/ci-connection/trigger`)
      .set('Cookie', owner.cookie)
      .send({})
      .expect(400);
    expect((noWs.body as ErrorBody).error.code).toBe('CI_TOKEN_REQUIRED');
  });
});
