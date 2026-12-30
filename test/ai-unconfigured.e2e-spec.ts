import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import { createTestApp, type ErrorBody } from './test-app';

type Ctx = Awaited<ReturnType<typeof createTestApp>>;

const DOC =
  'Users pay a merchant by scanning a VietQR code. Payments of 10,000,000 VND or more need an OTP.';

/** A server with no AI provider key at all: settings say so, uploads still work, analysis can't start. */
describe('AI on a server without provider keys (e2e)', () => {
  let app: INestApplication<App>;
  let http: Ctx['http'];
  let reset: Ctx['reset'];
  let signUp: Ctx['signUp'];
  let llm: Ctx['llm'];

  beforeAll(async () => {
    Object.assign(process.env, {
      ANTHROPIC_API_KEY: '',
      OPENAI_API_KEY: '',
      GEMINI_API_KEY: '',
    });
    ({ app, http, reset, signUp, llm } = await createTestApp());
  });
  beforeEach(() => reset());
  afterAll(() => app.close());

  it('status says AI is not ready; uploads are kept with the reason; analyze is refused', async () => {
    const owner = await signUp('Linh', 'linh@example.com');
    const status = await http()
      .get(`/workspaces/${owner.workspaceId}/ai-status`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(status.body.data).toEqual({
      ready: false,
      plan: 'free',
      selectedModel: null,
      effectiveModel: null,
      models: [],
    });

    const projectRes = await http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'VPW', name: 'VinaPay' })
      .expect(201);
    const projectId = (projectRes.body.data as { id: string }).id;

    const up = await http()
      .post(`/projects/${projectId}/requirements`)
      .set('Cookie', owner.cookie)
      .attach('file', Buffer.from(DOC, 'utf8'), 'Thanh toán QR.txt')
      .expect(201);
    expect(up.body.data).toMatchObject({
      code: 'REQ-1',
      title: 'Thanh toán QR',
      status: 'pending',
    });
    expect(up.body.data.error).toMatch(/AI is coming soon/);

    const again = await http()
      .post(`/projects/${projectId}/requirements/${up.body.data.id}/analyze`)
      .set('Cookie', owner.cookie)
      .expect(409);
    expect((again.body as ErrorBody).error.code).toBe('AI_NOT_CONFIGURED');
    expect(llm.calls).toHaveLength(0);
  });
});
