import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import {
  CapturingMailer,
  createTestApp,
  ErrorBody,
  sessionCookie,
  TEST_PASSWORD,
} from './test-app';

describe('API Tokens (e2e)', () => {
  let app: INestApplication<App>;
  let mailer: CapturingMailer;
  let http: ReturnType<Awaited<ReturnType<typeof createTestApp>>['http']>;
  let reset: () => Promise<void>;
  let signUp: Awaited<ReturnType<typeof createTestApp>>['signUp'];

  beforeAll(async () => {
    const ctx = await createTestApp();
    app = ctx.app;
    mailer = ctx.mailer;
    http = ctx.http();
    reset = ctx.reset;
    signUp = ctx.signUp;
  });

  beforeEach(async () => {
    await reset();
  });

  afterAll(async () => {
    await app.close();
  });

  it('creates, lists, and revokes workspace & project tokens with role checks', async () => {
    const owner = await signUp('Owner', 'owner@veriqa.test', 'Acme');

    // Create a project in Acme
    const projRes = await http
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'PAY', name: 'Payments', defaultEnvironment: 'staging' })
      .expect(201);
    const projectId = projRes.body.data.id as string;

    // Create workspace-wide token
    const createRes = await http
      .post(`/workspaces/${owner.workspaceId}/api-tokens`)
      .set('Cookie', owner.cookie)
      .send({ name: 'GitHub Actions', scopes: ['results:write'] })
      .expect(201);

    const rawToken = createRes.body.data.token as string;
    const apiToken = createRes.body.data.apiToken as {
      id: string;
      name: string;
      prefix: string;
      scopes: string[];
      projectId: string | null;
      tokenHash?: string;
    };

    expect(rawToken).toMatch(/^vq_live_/);
    expect(apiToken.prefix).toBe(rawToken.slice(0, 12));
    expect(apiToken.tokenHash).toBeUndefined();
    expect(apiToken.projectId).toBeNull();
    expect(apiToken.scopes).toEqual(['results:write']);

    // Create project-scoped token
    const scopedRes = await http
      .post(`/workspaces/${owner.workspaceId}/api-tokens`)
      .set('Cookie', owner.cookie)
      .send({ name: 'PAY CI', projectId })
      .expect(201);
    expect(scopedRes.body.data.apiToken.projectId).toBe(projectId);

    // List tokens (with pagination meta)
    const listRes = await http
      .get(`/workspaces/${owner.workspaceId}/api-tokens`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(listRes.body.data).toHaveLength(2);
    expect(listRes.body.meta).toEqual({ page: 1, pageSize: 20, total: 2 });

    const page2 = await http
      .get(`/workspaces/${owner.workspaceId}/api-tokens?page=2&pageSize=1`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(page2.body.data).toHaveLength(1);
    expect(page2.body.meta).toEqual({ page: 2, pageSize: 1, total: 2 });

    // Invite a member -> can list, cannot create or revoke
    await http
      .post(`/workspaces/${owner.workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .send({ email: 'member@veriqa.test', role: 'member' })
      .expect(201);
    const inviteToken = mailer.lastLinkToken('member@veriqa.test');
    const regMember = await http
      .post('/auth/register')
      .send({
        name: 'Member',
        email: 'member@veriqa.test',
        password: TEST_PASSWORD,
        invitationToken: inviteToken,
      })
      .expect(201);
    const memberCookie = sessionCookie(regMember);

    await http
      .get(`/workspaces/${owner.workspaceId}/api-tokens`)
      .set('Cookie', memberCookie)
      .expect(200);
    await http
      .post(`/workspaces/${owner.workspaceId}/api-tokens`)
      .set('Cookie', memberCookie)
      .send({ name: 'Unauthorized' })
      .expect(403);
    await http
      .delete(`/workspaces/${owner.workspaceId}/api-tokens/${apiToken.id}`)
      .set('Cookie', memberCookie)
      .expect(403);

    // Outsider gets 404
    const outsider = await signUp('Outsider', 'outsider@veriqa.test', 'Other');
    await http
      .get(`/workspaces/${owner.workspaceId}/api-tokens`)
      .set('Cookie', outsider.cookie)
      .expect(404);

    // Cross-workspace projectId -> 404
    const otherProj = await http
      .post(`/workspaces/${outsider.workspaceId}/projects`)
      .set('Cookie', outsider.cookie)
      .send({ key: 'OTH', name: 'Other', defaultEnvironment: 'development' })
      .expect(201);
    const crossRes = await http
      .post(`/workspaces/${owner.workspaceId}/api-tokens`)
      .set('Cookie', owner.cookie)
      .send({ name: 'Cross', projectId: otherProj.body.data.id })
      .expect(404);
    expect((crossRes.body as ErrorBody).error.code).toBe('PROJECT_NOT_FOUND');

    // Revoke token
    await http
      .delete(`/workspaces/${owner.workspaceId}/api-tokens/${apiToken.id}`)
      .set('Cookie', owner.cookie)
      .expect(204);

    // Revoking again -> 404
    const again = await http
      .delete(`/workspaces/${owner.workspaceId}/api-tokens/${apiToken.id}`)
      .set('Cookie', owner.cookie)
      .expect(404);
    expect((again.body as ErrorBody).error.code).toBe('API_TOKEN_NOT_FOUND');

    // Active list only has 1 left
    const afterList = await http
      .get(`/workspaces/${owner.workspaceId}/api-tokens`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(afterList.body.data).toHaveLength(1);
  });
});
