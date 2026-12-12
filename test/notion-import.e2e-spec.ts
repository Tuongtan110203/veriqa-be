import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { DB, type Database } from '../src/db/database.module';
import { LlmClient } from '../src/modules/ai/llm-client';
import { Mailer } from '../src/modules/mail/mailer';
import {
  normalizeNotionId,
  NotionClient,
  type NotionBotInfo,
  type NotionOAuthExchange,
  type NotionPageContent,
  type NotionSearchPage,
} from '../src/modules/requirements/notion-client';
import { RequirementErrors } from '../src/modules/requirements/requirements.errors';
import {
  CapturingMailer,
  type ErrorBody,
  ScriptedLlm,
  sessionCookie,
  TEST_PASSWORD,
} from './test-app';

class FakeNotionClient extends NotionClient {
  failAuth = false;
  pages: (NotionSearchPage & { markdown: string })[] = [
    {
      id: '11111111-1111-1111-1111-111111111111',
      title: 'VietQR Refund Flow',
      path: 'Product Specs',
      kind: 'page',
      status: null,
      url: 'https://www.notion.so/aurora/VietQR-Refund-11111111111111111111111111111111',
      lastEditedTime: '2026-12-10T10:00:00.000Z',
      markdown:
        '# VietQR Refund Flow\n\nMerchants can refund a VietQR payment within 7 days up to the original transaction amount.',
    },
    {
      id: '22222222-2222-2222-2222-222222222222',
      title: 'PRD-118 Split Bill',
      path: 'Requirements DB',
      kind: 'row',
      status: 'Ready for QA',
      url: 'https://www.notion.so/aurora/Split-Bill-22222222222222222222222222222222',
      lastEditedTime: '2026-12-10T09:00:00.000Z',
      markdown:
        '# PRD-118 Split Bill\n\nUsers can split any completed wallet transaction with up to 10 contacts.',
    },
    {
      id: '33333333-3333-3333-3333-333333333333',
      title: 'Empty Draft',
      path: 'Workspace',
      kind: 'page',
      status: null,
      url: 'https://www.notion.so/aurora/Empty-33333333333333333333333333333333',
      lastEditedTime: '2026-12-10T08:00:00.000Z',
      markdown: 'Too short',
    },
  ];

  getSelf(token: string): Promise<NotionBotInfo> {
    if (this.failAuth || token.includes('invalid')) {
      return Promise.reject(
        RequirementErrors.notionApiError('API token is invalid.'),
      );
    }
    return Promise.resolve({
      botId: 'bot-aurora-1',
      workspaceId: 'notion-ws-aurora',
      workspaceName: 'Aurora Product Notion',
      workspaceIcon: null,
    });
  }

  exchangeOAuthCode(): Promise<NotionOAuthExchange> {
    return Promise.resolve({
      accessToken: 'ntn_oauth_fake_token_9999',
      botId: 'bot-aurora-1',
      workspaceId: 'notion-ws-aurora',
      workspaceName: 'Aurora Product Notion',
      workspaceIcon: null,
    });
  }

  searchPages(_token: string, query?: string): Promise<NotionSearchPage[]> {
    const q = (query ?? '').trim().toLowerCase();
    return Promise.resolve(
      this.pages
        .filter((p) => !q || p.title.toLowerCase().includes(q))
        .map((p) => ({
          id: p.id,
          title: p.title,
          path: p.path,
          kind: p.kind,
          status: p.status,
          url: p.url,
          lastEditedTime: p.lastEditedTime,
        })),
    );
  }

  getPageWithMarkdown(
    _token: string,
    pageIdOrUrl: string,
  ): Promise<NotionPageContent> {
    const id = normalizeNotionId(pageIdOrUrl);
    const hit = this.pages.find((p) => p.id === id);
    if (!hit) return Promise.reject(RequirementErrors.notionPageNotFound());
    return Promise.resolve({
      id: hit.id,
      title: hit.title,
      path: hit.path,
      url: hit.url,
      lastEditedTime: hit.lastEditedTime,
      markdown: hit.markdown,
    });
  }
}

describe('Notion Import & Sync (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let mailer: CapturingMailer;
  let llm: ScriptedLlm;
  let notion: FakeNotionClient;

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    mailer = new CapturingMailer();
    llm = new ScriptedLlm();
    notion = new FakeNotionClient();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Mailer)
      .useValue(mailer)
      .overrideProvider(LlmClient)
      .useValue(llm)
      .overrideProvider(NotionClient)
      .useValue(notion)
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
    llm.calls.length = 0;
    llm.queue.length = 0;
    llm.fallback = null;
    notion.failAuth = false;
    notion.pages[0].title = 'VietQR Refund Flow';
    notion.pages[0].markdown =
      '# VietQR Refund Flow\n\nMerchants can refund a VietQR payment within 7 days up to the original transaction amount.';
    notion.pages[0].lastEditedTime = '2026-12-10T10:00:00.000Z';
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
      userId: me.body.data.user.id as string,
      workspaceId: me.body.data.workspaces[0].id as string,
    };
  }

  async function inviteAndJoin(
    ownerCookie: string,
    workspaceId: string,
    name: string,
    email: string,
    role: 'admin' | 'member' | 'viewer',
  ) {
    await http()
      .post(`/workspaces/${workspaceId}/invitations`)
      .set('Cookie', ownerCookie)
      .send({ email, role })
      .expect(201);
    const token = mailer.lastLinkToken(email);
    const reg = await http()
      .post('/auth/register')
      .send({ name, email, password: TEST_PASSWORD, invitationToken: token })
      .expect(201);
    return { cookie: sessionCookie(reg) };
  }

  it('connects Notion with token, lists/previews pages, imports requirements, detects out-of-sync, and syncs updates', async () => {
    const owner = await signUp('Owner', 'owner-notion@veriqa.test');
    const proj = await http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ name: 'VinaPay', key: 'VPW' })
      .expect(201);
    const projectId = proj.body.data.id as string;

    // Not connected yet
    const initStatus = await http()
      .get(`/workspaces/${owner.workspaceId}/notion`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(initStatus.body.data.connected).toBe(false);

    await http()
      .post(`/projects/${projectId}/requirements/import-notion`)
      .set('Cookie', owner.cookie)
      .send({
        pageIds: ['11111111-1111-1111-1111-111111111111'],
        autoAnalyze: false,
      })
      .expect(404)
      .expect((r) => {
        expect((r.body as ErrorBody).error.code).toBe('NOTION_NOT_CONNECTED');
      });

    // Invalid token -> 502 NOTION_API_ERROR
    await http()
      .post(`/workspaces/${owner.workspaceId}/notion/token`)
      .set('Cookie', owner.cookie)
      .send({ token: 'ntn_invalid_secret_1234' })
      .expect(502)
      .expect((r) => {
        expect((r.body as ErrorBody).error.code).toBe('NOTION_API_ERROR');
      });

    // Valid token -> connected, never leaks encrypted token
    const connected = await http()
      .post(`/workspaces/${owner.workspaceId}/notion/token`)
      .set('Cookie', owner.cookie)
      .send({ token: 'ntn_valid_secret_9876' })
      .expect(201);
    expect(connected.body.data.connected).toBe(true);
    expect(connected.body.data.connection.notionWorkspaceName).toBe(
      'Aurora Product Notion',
    );
    expect(connected.body.data.connection.tokenLast4).toBe('9876');
    expect(connected.body.data.connection.tokenEncrypted).toBeUndefined();

    // Search + Preview
    const listRes = await http()
      .get(`/workspaces/${owner.workspaceId}/notion/pages`)
      .query({ q: 'VietQR', projectId })
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.data[0].importedRequirementCode).toBeNull();

    const prevRes = await http()
      .get(
        `/workspaces/${owner.workspaceId}/notion/pages/11111111-1111-1111-1111-111111111111`,
      )
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(prevRes.body.data.excerpt).toContain('Merchants can refund');

    // Import page by URL + page by UUID
    const imported = await http()
      .post(`/projects/${projectId}/requirements/import-notion`)
      .set('Cookie', owner.cookie)
      .send({
        pageIds: [
          'https://www.notion.so/aurora/VietQR-Refund-11111111111111111111111111111111',
          '22222222-2222-2222-2222-222222222222',
        ],
        autoAnalyze: false,
      })
      .expect(201);

    expect(imported.body.data).toHaveLength(2);
    const req1 = imported.body.data[0];
    expect(req1.source).toBe('notion');
    expect(req1.format).toBe('notion');
    expect(req1.notionPageId).toBe('11111111-1111-1111-1111-111111111111');
    expect(req1.notionPath).toBe('Product Specs');
    expect(req1.contentText).toContain('Merchants can refund');

    // Duplicate import rejected with 409 NOTION_PAGE_ALREADY_IMPORTED
    await http()
      .post(`/projects/${projectId}/requirements/import-notion`)
      .set('Cookie', owner.cookie)
      .send({
        pageIds: ['11111111-1111-1111-1111-111111111111'],
        autoAnalyze: false,
      })
      .expect(409)
      .expect((r) => {
        expect((r.body as ErrorBody).error.code).toBe(
          'NOTION_PAGE_ALREADY_IMPORTED',
        );
      });

    // Empty page -> 422 NOTION_EMPTY_PAGE
    await http()
      .post(`/projects/${projectId}/requirements/import-notion`)
      .set('Cookie', owner.cookie)
      .send({
        pageIds: ['33333333-3333-3333-3333-333333333333'],
        autoAnalyze: false,
      })
      .expect(422)
      .expect((r) => {
        expect((r.body as ErrorBody).error.code).toBe('NOTION_EMPTY_PAGE');
      });

    // Simulate edit in Notion -> listPages flags outOfSync = true
    notion.pages[0].title = 'VietQR Refund Flow v2';
    notion.pages[0].markdown =
      '# VietQR Refund Flow v2\n\nMerchants can refund within 14 days with partial refund support.';
    notion.pages[0].lastEditedTime = '2099-01-01T00:00:00.000Z';

    const listAfter = await http()
      .get(`/workspaces/${owner.workspaceId}/notion/pages`)
      .query({ projectId })
      .set('Cookie', owner.cookie)
      .expect(200);
    const hit = (
      listAfter.body.data as Array<{
        id: string;
        importedRequirementCode: string | null;
        outOfSync: boolean;
      }>
    ).find((p) => p.id === '11111111-1111-1111-1111-111111111111');
    expect(hit?.importedRequirementCode).toBe(req1.code);
    expect(hit?.outOfSync).toBe(true);

    // Sync updates requirement content & title
    const synced = await http()
      .post(`/projects/${projectId}/requirements/${req1.id}/sync-notion`)
      .set('Cookie', owner.cookie)
      .send({ reanalyze: false })
      .expect(200);
    expect(synced.body.data.title).toBe('VietQR Refund Flow v2');
    expect(synced.body.data.contentText).toContain('within 14 days');

    // Sync on an uploaded non-Notion requirement -> 400 REQUIREMENT_NOT_FROM_NOTION
    const uploaded = await http()
      .post(`/projects/${projectId}/requirements`)
      .set('Cookie', owner.cookie)
      .field('autoAnalyze', 'false')
      .attach(
        'file',
        Buffer.from('Requirement body with enough characters for upload.'),
        'local-spec.md',
      )
      .expect(201);
    await http()
      .post(
        `/projects/${projectId}/requirements/${uploaded.body.data.id}/sync-notion`,
      )
      .set('Cookie', owner.cookie)
      .send({})
      .expect(400)
      .expect((r) => {
        expect((r.body as ErrorBody).error.code).toBe(
          'REQUIREMENT_NOT_FROM_NOTION',
        );
      });

    // Disconnect
    await http()
      .delete(`/workspaces/${owner.workspaceId}/notion`)
      .set('Cookie', owner.cookie)
      .expect(204);
    const afterDisconnect = await http()
      .get(`/workspaces/${owner.workspaceId}/notion`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(afterDisconnect.body.data.connected).toBe(false);
  });

  it('enforces auth, role matrix, tenant isolation (IDOR), and validation rules', async () => {
    const owner = await signUp('Owner', 'owner-rbac@veriqa.test');
    const outsider = await signUp('Outsider', 'outsider-rbac@veriqa.test');
    const member = await inviteAndJoin(
      owner.cookie,
      owner.workspaceId,
      'Member',
      'member-rbac@veriqa.test',
      'member',
    );
    const viewer = await inviteAndJoin(
      owner.cookie,
      owner.workspaceId,
      'Viewer',
      'viewer-rbac@veriqa.test',
      'viewer',
    );

    const proj = await http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ name: 'Core', key: 'CORE' })
      .expect(201);
    const projectId = proj.body.data.id as string;

    // Unauthenticated -> 401
    await http().get(`/workspaces/${owner.workspaceId}/notion`).expect(401);

    // Non-member -> 404 (no existence leak)
    await http()
      .get(`/workspaces/${owner.workspaceId}/notion`)
      .set('Cookie', outsider.cookie)
      .expect(404);
    await http()
      .post(`/projects/${projectId}/requirements/import-notion`)
      .set('Cookie', outsider.cookie)
      .send({ pageIds: ['11111111-1111-1111-1111-111111111111'] })
      .expect(404);

    // Member cannot connect token (admin+ required)
    await http()
      .post(`/workspaces/${owner.workspaceId}/notion/token`)
      .set('Cookie', member.cookie)
      .send({ token: 'ntn_valid_secret_9876' })
      .expect(403)
      .expect((r) => {
        expect((r.body as ErrorBody).error.code).toBe('INSUFFICIENT_ROLE');
      });

    // Owner connects Notion
    await http()
      .post(`/workspaces/${owner.workspaceId}/notion/token`)
      .set('Cookie', owner.cookie)
      .send({ token: 'ntn_valid_secret_9876' })
      .expect(201);

    // Viewer can read status, cannot list pages or import
    await http()
      .get(`/workspaces/${owner.workspaceId}/notion`)
      .set('Cookie', viewer.cookie)
      .expect(200);
    await http()
      .get(`/workspaces/${owner.workspaceId}/notion/pages`)
      .set('Cookie', viewer.cookie)
      .expect(403);
    await http()
      .post(`/projects/${projectId}/requirements/import-notion`)
      .set('Cookie', viewer.cookie)
      .send({ pageIds: ['11111111-1111-1111-1111-111111111111'] })
      .expect(403);

    // Member can list and import
    await http()
      .get(`/workspaces/${owner.workspaceId}/notion/pages`)
      .set('Cookie', member.cookie)
      .expect(200);
    await http()
      .post(`/projects/${projectId}/requirements/import-notion`)
      .set('Cookie', member.cookie)
      .send({
        pageIds: ['11111111-1111-1111-1111-111111111111'],
        autoAnalyze: false,
      })
      .expect(201);

    // Validation BVA: short token, empty pageIds, unknown field -> 400 VALIDATION_FAILED
    await http()
      .post(`/workspaces/${owner.workspaceId}/notion/token`)
      .set('Cookie', owner.cookie)
      .send({ token: 'short' })
      .expect(400)
      .expect((r) => {
        expect((r.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
      });
    await http()
      .post(`/projects/${projectId}/requirements/import-notion`)
      .set('Cookie', owner.cookie)
      .send({ pageIds: [], extraField: true })
      .expect(400)
      .expect((r) => {
        expect((r.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
      });
  });

  it('previews Notion diff with AI-suggested ACs, applies approved ACs preserving existing links, and promotes risks to ACs', async () => {
    const owner = await signUp('Owner', 'owner-diff@veriqa.test');
    const proj = await http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ name: 'Pay', key: 'PAY' })
      .expect(201);
    const projectId = proj.body.data.id as string;

    await http()
      .post(`/workspaces/${owner.workspaceId}/notion/token`)
      .set('Cookie', owner.cookie)
      .send({ token: 'ntn_valid_secret_9876' })
      .expect(201);

    const imported = await http()
      .post(`/projects/${projectId}/requirements/import-notion`)
      .set('Cookie', owner.cookie)
      .send({
        pageIds: ['11111111-1111-1111-1111-111111111111'],
        autoAnalyze: false,
      })
      .expect(201);
    const reqId = imported.body.data[0].id as string;

    // Add initial criterion AC1 (e.g. promoted from a risk) and link a test case to it
    const withAc1 = await http()
      .post(`/projects/${projectId}/requirements/${reqId}/criteria`)
      .set('Cookie', owner.cookie)
      .send({
        texts: [
          'Refund succeeds within 7 days up to original amount.',
          'Refund succeeds within 7 days up to original amount.', // duplicate skipped
        ],
      })
      .expect(201);
    expect(withAc1.body.data.criteria).toHaveLength(1);
    expect(withAc1.body.data.criteria[0].code).toBe('AC1');

    const tc = await http()
      .post(`/projects/${projectId}/test-cases`)
      .set('Cookie', owner.cookie)
      .send({ title: 'Refund within 7 days' })
      .expect(201);
    await http()
      .put(
        `/projects/${projectId}/requirements/${reqId}/test-cases/${tc.body.data.id}`,
      )
      .set('Cookie', owner.cookie)
      .send({ criteria: ['AC1'] })
      .expect(200);

    // Validation check on /criteria
    await http()
      .post(`/projects/${projectId}/requirements/${reqId}/criteria`)
      .set('Cookie', owner.cookie)
      .send({ texts: [] })
      .expect(400);

    // Edit Notion page -> preview sync diff with AI suggestions
    notion.pages[0].title = 'VietQR Refund Flow v2';
    notion.pages[0].markdown =
      '# VietQR Refund Flow\n\nMerchants can refund a VietQR payment within 7 days up to the original transaction amount.\n\n- Partial refunds require manager PIN above 5,000,000 VND.';
    notion.pages[0].lastEditedTime = '2099-02-01T00:00:00.000Z';

    llm.queue.push({
      model: 'mock',
      inputTokens: 120,
      outputTokens: 60,
      json: {
        suggestedCriteria: [
          'Refund succeeds within 7 days up to original amount.', // duplicate of AC1 -> filtered out
          'Require manager PIN for partial refunds above 5,000,000 VND.',
        ],
        updatedSummary:
          'Supports standard and partial VietQR refunds with PIN step-up.',
        newRisks: [
          'PIN lockout threshold after wrong attempts is unspecified.',
        ],
      },
    });

    const preview = await http()
      .post(`/projects/${projectId}/requirements/${reqId}/sync-notion/preview`)
      .set('Cookie', owner.cookie)
      .send({ suggestWithAi: true })
      .expect(200);

    expect(preview.body.data.hasChanges).toBe(true);
    expect(preview.body.data.titleChanged).toBe(true);
    expect(preview.body.data.diff.addedLines).toBeGreaterThanOrEqual(1);
    expect(preview.body.data.suggestedCriteria).toEqual([
      'Require manager PIN for partial refunds above 5,000,000 VND.',
    ]);
    expect(preview.body.data.newRisks).toEqual([
      'PIN lockout threshold after wrong attempts is unspecified.',
    ]);

    // Apply approved sync -> appends AC2 while preserving AC1 & its test case link!
    const applied = await http()
      .post(`/projects/${projectId}/requirements/${reqId}/sync-notion/apply`)
      .set('Cookie', owner.cookie)
      .send({
        title: preview.body.data.newTitle,
        contentText: preview.body.data.newContentText,
        notionUrl: preview.body.data.notionUrl,
        notionPath: preview.body.data.notionPath,
        sourceChangedAt: preview.body.data.sourceChangedAt,
        approvedCriteria: preview.body.data.suggestedCriteria,
        summary: preview.body.data.updatedSummary,
        addRisks: preview.body.data.newRisks,
      })
      .expect(200);

    expect(applied.body.data.title).toBe('VietQR Refund Flow v2');
    expect(applied.body.data.criteria).toHaveLength(2);
    expect(applied.body.data.criteria[0].code).toBe('AC1');
    expect(applied.body.data.criteria[0].covered).toBe(true);
    expect(applied.body.data.criteria[1].code).toBe('AC2');
    expect(applied.body.data.criteria[1].text).toBe(
      'Require manager PIN for partial refunds above 5,000,000 VND.',
    );
    expect(applied.body.data.risks).toContain(
      'PIN lockout threshold after wrong attempts is unspecified.',
    );
  });
});
