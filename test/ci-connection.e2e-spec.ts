import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { DB, type Database } from '../src/db/database.module';
import { LlmClient } from '../src/modules/ai/llm-client';
import {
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

  listBranches(): Promise<GithubBranch[]> {
    return Promise.resolve(this.branches);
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

  createWorkflowPullRequest(opts: {
    repoOwner: string;
    repoName: string;
    baseBranch: string;
    workflowFile: string;
  }) {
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
    await db.execute(
      sql`TRUNCATE users, workspaces, verification_tokens, project_counters, tags RESTART IDENTITY CASCADE`,
    );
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

  it('keeps the code repository apart from the tests repository: set, keep, clear', async () => {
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

    // by default there is no separate code repository
    const first = await put({ githubToken: 'github_pat_tests_1111' }).expect(
      200,
    );
    expect(first.body.data.connection).toMatchObject({
      sourceRepoOwner: null,
      sourceRepoName: null,
      sourceTokenLast4: null,
    });

    // name the code repository, with its own token
    const set = await put({
      source: {
        repoOwner: 'acme',
        repoName: 'shop-app',
        defaultBranch: 'develop',
        token: 'github_pat_code_2222',
      },
    }).expect(200);
    expect(set.body.data.connection).toMatchObject({
      repoName: 'shop-tests',
      sourceRepoOwner: 'acme',
      sourceRepoName: 'shop-app',
      sourceDefaultBranch: 'develop',
      sourceTokenLast4: '2222',
    });
    expect(JSON.stringify(set.body)).not.toContain('github_pat_code');

    // a later save that does not mention `source` leaves it alone
    const kept = await put({ defaultBranch: 'main' }).expect(200);
    expect(kept.body.data.connection).toMatchObject({
      sourceRepoName: 'shop-app',
      sourceTokenLast4: '2222',
    });

    // an incomplete or invalid source is refused
    const bad = await put({ source: { repoOwner: 'acme' } }).expect(400);
    expect((bad.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
    await put({ source: { repoOwner: 'acme', repoName: 'bad name!' } }).expect(
      400,
    );

    // null puts it back to "same repository as the tests"
    const cleared = await put({ source: null }).expect(200);
    expect(cleared.body.data.connection).toMatchObject({
      sourceRepoOwner: null,
      sourceRepoName: null,
      sourceTokenLast4: null,
    });
    const view = await http()
      .get(`/projects/${projectId}/ci-connection`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(view.body.data.sourceRepoName).toBeNull();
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
