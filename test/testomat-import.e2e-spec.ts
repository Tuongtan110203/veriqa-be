import request from 'supertest';
import { TestManagementErrors } from '../src/modules/test-management/test-management.errors';
import {
  normalizeTestomatBaseUrl,
  type TestomatAuth,
  TestomatClient,
  type TestomatProjectInfo,
  type TestomatSuiteNode,
  type TestomatTestItem,
} from '../src/modules/test-management/testomat-client';
import { createTestApp, type ErrorBody } from './test-app';

class FakeTestomatClient extends TestomatClient {
  suitesTree: TestomatSuiteNode[] = [
    {
      id: 'folder-auth',
      title: 'Auth',
      fileType: 'folder',
      parentId: null,
      testCount: 3,
      file: null,
      children: [
        {
          id: 'suite-login',
          title: 'Login',
          fileType: 'file',
          parentId: 'folder-auth',
          testCount: 2,
          file: 'tests/auth/login.spec.ts',
          children: [],
        },
        {
          id: 'suite-forgot',
          title: 'Forgot password',
          fileType: 'file',
          parentId: 'folder-auth',
          testCount: 1,
          file: 'tests/auth/forgot.spec.ts',
          children: [],
        },
      ],
    },
    {
      id: 'suite-billing',
      title: 'Billing',
      fileType: 'file',
      parentId: null,
      testCount: 1,
      file: null,
      children: [],
    },
  ];

  testsBySuite: Record<string, TestomatTestItem[]> = {
    'suite-login': [
      {
        id: 't-1',
        title: 'User logs in with valid credentials @smoke',
        cleanTitle: 'User logs in with valid credentials',
        description: [
          '### Preconditions',
          'User has an active account.',
          '### Steps',
          '1. Open the login page.',
          '2. Enter valid email and password and submit.',
          '### Expected results',
          '1. Login form is displayed.',
          '2. User is redirected to the dashboard.',
        ].join('\n'),
        state: 'manual',
        priority: 'important',
        suiteId: 'suite-login',
        tags: ['smoke'],
        labels: ['Critical'],
        code: null,
      },
      {
        id: 't-2',
        title: 'Invalid password shows error @regression',
        cleanTitle: null,
        description: 'Automated Playwright test verifying error banner.',
        state: 'automated',
        priority: 'normal',
        suiteId: 'suite-login',
        tags: ['regression'],
        labels: ['automated'],
        code: "test('invalid', async () => {});",
      },
    ],
    'suite-forgot': [
      {
        id: 't-3',
        title: 'Reset password sends email',
        cleanTitle: 'Reset password sends email',
        description:
          '### Steps\n1. Request reset link.\n### Expected results\nEmail is sent.',
        state: 'manual',
        priority: 'low',
        suiteId: 'suite-forgot',
        tags: [],
        labels: [],
        code: null,
      },
    ],
    'suite-billing': [
      {
        id: 't-4',
        title: 'Upgrade plan with card',
        cleanTitle: 'Upgrade plan with card',
        description: null,
        state: 'manual',
        priority: 'critical',
        suiteId: 'suite-billing',
        tags: ['billing'],
        labels: [],
        code: null,
      },
    ],
  };

  private checkAuth(auth: TestomatAuth) {
    normalizeTestomatBaseUrl(auth.baseUrl);
    if (auth.apiToken.includes('invalid')) {
      throw TestManagementErrors.testomatAuthFailed();
    }
  }

  getProjectInfo(auth: TestomatAuth): Promise<TestomatProjectInfo> {
    this.checkAuth(auth);
    return Promise.resolve({
      id: auth.projectId,
      title: 'Savoy',
      framework: 'playwright',
      language: 'ts',
    });
  }

  listSuites(auth: TestomatAuth): Promise<TestomatSuiteNode[]> {
    this.checkAuth(auth);
    return Promise.resolve(this.suitesTree);
  }

  listTestsForSuite(
    auth: TestomatAuth,
    suiteId: string,
  ): Promise<TestomatTestItem[]> {
    this.checkAuth(auth);
    // Simulate Testomat.io returning all subtree tests when queried with a folder ID.
    if (suiteId === 'folder-auth') {
      return Promise.resolve([
        ...(this.testsBySuite['suite-login'] ?? []),
        ...(this.testsBySuite['suite-forgot'] ?? []),
      ]);
    }
    return Promise.resolve(this.testsBySuite[suiteId] ?? []);
  }
}

describe('Testomat.io import (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  const fakeClient = new FakeTestomatClient();

  beforeAll(async () => {
    ctx = await createTestApp((b) =>
      b.overrideProvider(TestomatClient).useValue(fakeClient),
    );
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await ctx.reset();
  });

  const createProject = async (cookie: string, workspaceId: string) => {
    const res = await ctx
      .http()
      .post(`/workspaces/${workspaceId}/projects`)
      .set('Cookie', cookie)
      .send({ name: 'Savoy Digital', key: 'SD' })
      .expect(201);
    return (res.body.data as { id: string }).id;
  };

  it('lists Testomat.io suites and imports only the selected suites with hierarchy and parsed steps', async () => {
    const owner = await ctx.signUp('Owner', 'owner@veriqa.dev');
    const projectId = await createProject(owner.cookie, owner.workspaceId);

    // 1. Initially not connected
    const connBefore = await ctx
      .http()
      .get(`/projects/${projectId}/testomat/connection`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(connBefore.body.data).toMatchObject({
      connected: false,
      testomatProjectId: null,
    });

    // 2. Preview suites from Testomat.io (saves credentials for this project)
    const preview = await ctx
      .http()
      .post(`/projects/${projectId}/testomat/suites`)
      .set('Cookie', owner.cookie)
      .send({
        apiToken: 'tstmt_valid_token',
        testomatProjectId: 'savoy-3e4f3',
      })
      .expect(200);

    expect(preview.body.data.project).toEqual({
      id: 'savoy-3e4f3',
      title: 'Savoy',
      framework: 'playwright',
      language: 'ts',
    });
    expect(preview.body.data.suites).toHaveLength(2);

    // 3. Connection is now saved (never returns apiToken)
    const connAfter = await ctx
      .http()
      .get(`/projects/${projectId}/testomat/connection`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(connAfter.body.data).toMatchObject({
      connected: true,
      testomatProjectId: 'savoy-3e4f3',
    });
    expect(connAfter.body.data.apiToken).toBeUndefined();

    // 4. Subsequent suites fetch & import work without re-sending apiToken/testomatProjectId
    await ctx
      .http()
      .post(`/projects/${projectId}/testomat/suites`)
      .set('Cookie', owner.cookie)
      .send({})
      .expect(200);

    const imported = await ctx
      .http()
      .post(`/projects/${projectId}/testomat/import`)
      .set('Cookie', owner.cookie)
      .send({
        suiteIds: ['folder-auth'],
        includeChildSuites: true,
        preserveHierarchy: true,
        defaultStatus: 'active',
      })
      .expect(200);

    expect(imported.body.data.suitesCreated).toBe(3);
    expect(imported.body.data.casesCreated).toBe(3);

    // Verify suites hierarchy in Veriqa
    const suitesRes = await ctx
      .http()
      .get(`/projects/${projectId}/suites`)
      .set('Cookie', owner.cookie)
      .expect(200);
    const veriqaSuites = suitesRes.body.data as {
      id: string;
      name: string;
      kind: string;
      parentId: string | null;
      caseCount: number;
    }[];
    expect(veriqaSuites).toHaveLength(3);
    const authFolder = veriqaSuites.find((s) => s.name === 'Auth')!;
    const loginSuite = veriqaSuites.find((s) => s.name === 'Login')!;
    const forgotSuite = veriqaSuites.find((s) => s.name === 'Forgot password')!;
    expect(authFolder.kind).toBe('folder');
    expect(authFolder.parentId).toBeNull();
    expect(loginSuite.parentId).toBe(authFolder.id);
    expect(loginSuite.caseCount).toBe(2);
    expect(forgotSuite.parentId).toBe(authFolder.id);
    expect(forgotSuite.caseCount).toBe(1);

    // Verify imported test cases details (steps, tags, priority, automated, markdown fallback)
    const casesRes = await ctx
      .http()
      .get(`/projects/${projectId}/test-cases`)
      .set('Cookie', owner.cookie)
      .expect(200);
    const cases = casesRes.body.data as { id: string; title: string }[];
    expect(cases).toHaveLength(3);
    expect(cases.map((c) => c.title)).not.toContain('Upgrade plan with card');

    const loginCase = cases.find(
      (c) => c.title === 'User logs in with valid credentials',
    )!;
    const loginDetail = await ctx
      .http()
      .get(`/projects/${projectId}/test-cases/${loginCase.id}`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(loginDetail.body.data).toMatchObject({
      priority: 'high',
      status: 'active',
      format: 'steps',
      automated: false,
      preconditions: 'User has an active account.',
      tags: ['Critical', 'smoke'],
      steps: [
        {
          action: 'Open the login page.',
          expected: 'Login form is displayed.',
        },
        {
          action: 'Enter valid email and password and submit.',
          expected: 'User is redirected to the dashboard.',
        },
      ],
    });

    const autoCase = cases.find(
      (c) => c.title === 'Invalid password shows error',
    )!;
    const autoDetail = await ctx
      .http()
      .get(`/projects/${projectId}/test-cases/${autoCase.id}`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(autoDetail.body.data).toMatchObject({
      priority: 'medium',
      format: 'markdown',
      automated: true,
      body: 'Automated Playwright test verifying error banner.',
      tags: ['automated', 'regression'],
    });
  });

  it('supports flat import into an existing Veriqa targetSuiteId', async () => {
    const owner = await ctx.signUp('Owner', 'owner2@veriqa.dev');
    const projectId = await createProject(owner.cookie, owner.workspaceId);

    const targetSuiteRes = await ctx
      .http()
      .post(`/projects/${projectId}/suites`)
      .set('Cookie', owner.cookie)
      .send({ name: 'Imported Bucket', kind: 'suite' })
      .expect(201);
    const targetSuiteId = (targetSuiteRes.body.data as { id: string }).id;

    const imported = await ctx
      .http()
      .post(`/projects/${projectId}/testomat/import`)
      .set('Cookie', owner.cookie)
      .send({
        apiToken: 'tstmt_valid_token',
        testomatProjectId: 'savoy-3e4f3',
        suiteIds: ['suite-billing'],
        preserveHierarchy: false,
        targetSuiteId,
      })
      .expect(200);

    expect(imported.body.data).toMatchObject({
      suitesCreated: 0,
      casesCreated: 1,
    });

    const casesRes = await ctx
      .http()
      .get(`/projects/${projectId}/test-cases?suiteId=${targetSuiteId}`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(casesRes.body.data).toHaveLength(1);
    expect(casesRes.body.data[0].priority).toBe('critical');
  });

  it('rejects invalid credentials, non-HTTPS baseUrl, and unknown suite IDs', async () => {
    const owner = await ctx.signUp('Owner', 'owner3@veriqa.dev');
    const projectId = await createProject(owner.cookie, owner.workspaceId);

    const badAuth = await ctx
      .http()
      .post(`/projects/${projectId}/testomat/suites`)
      .set('Cookie', owner.cookie)
      .send({
        apiToken: 'invalid-token',
        testomatProjectId: 'savoy-3e4f3',
      })
      .expect(400);
    expect((badAuth.body as ErrorBody).error.code).toBe('TESTOMAT_AUTH_FAILED');

    const badUrl = await ctx
      .http()
      .post(`/projects/${projectId}/testomat/suites`)
      .set('Cookie', owner.cookie)
      .send({
        apiToken: 'tstmt_valid_token',
        testomatProjectId: 'savoy-3e4f3',
        baseUrl: 'http://app.testomat.io',
      })
      .expect(400);
    expect((badUrl.body as ErrorBody).error.code).toBe(
      'TESTOMAT_INVALID_BASE_URL',
    );

    const missingSuite = await ctx
      .http()
      .post(`/projects/${projectId}/testomat/import`)
      .set('Cookie', owner.cookie)
      .send({
        apiToken: 'tstmt_valid_token',
        testomatProjectId: 'savoy-3e4f3',
        suiteIds: ['does-not-exist'],
      })
      .expect(404);
    expect((missingSuite.body as ErrorBody).error.code).toBe(
      'TESTOMAT_SUITE_NOT_FOUND',
    );

    // Disconnect and verify empty payload is rejected with TESTOMAT_NOT_CONNECTED
    await ctx
      .http()
      .delete(`/projects/${projectId}/testomat/connection`)
      .set('Cookie', owner.cookie)
      .expect(204);

    const notConnected = await ctx
      .http()
      .post(`/projects/${projectId}/testomat/suites`)
      .set('Cookie', owner.cookie)
      .send({})
      .expect(400);
    expect((notConnected.body as ErrorBody).error.code).toBe(
      'TESTOMAT_NOT_CONNECTED',
    );
  });

  it('enforces auth, project membership (404), and member+ role (403 for viewer)', async () => {
    const owner = await ctx.signUp('Owner', 'owner4@veriqa.dev');
    const projectId = await createProject(owner.cookie, owner.workspaceId);
    const outsider = await ctx.signUp('Outsider', 'outsider@veriqa.dev');
    const viewer = await ctx.signUp('Viewer', 'viewer@veriqa.dev');

    // Invite viewer to workspace
    await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .send({ email: 'viewer@veriqa.dev', role: 'viewer' })
      .expect(201);
    const acceptToken = ctx.mailer.lastLinkToken('viewer@veriqa.dev');
    await ctx
      .http()
      .post('/invitations/accept')
      .set('Cookie', viewer.cookie)
      .send({ token: acceptToken })
      .expect(200);

    const payload = {
      apiToken: 'tstmt_valid_token',
      testomatProjectId: 'savoy-3e4f3',
      suiteIds: ['suite-billing'],
    };

    // Unauthenticated -> 401
    await request(ctx.app.getHttpServer())
      .post(`/projects/${projectId}/testomat/suites`)
      .send(payload)
      .expect(401);

    // Outsider -> 404
    await ctx
      .http()
      .post(`/projects/${projectId}/testomat/import`)
      .set('Cookie', outsider.cookie)
      .send(payload)
      .expect(404);

    // Viewer -> 403
    await ctx
      .http()
      .post(`/projects/${projectId}/testomat/suites`)
      .set('Cookie', viewer.cookie)
      .send({
        apiToken: 'tstmt_valid_token',
        testomatProjectId: 'savoy-3e4f3',
      })
      .expect(403);

    await ctx
      .http()
      .post(`/projects/${projectId}/testomat/import`)
      .set('Cookie', viewer.cookie)
      .send(payload)
      .expect(403);
  });
});
