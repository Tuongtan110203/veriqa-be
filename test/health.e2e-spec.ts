import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import { createTestApp } from './test-app';

type Ctx = Awaited<ReturnType<typeof createTestApp>>;

describe('Health (e2e)', () => {
  let app: INestApplication<App>;
  let http: Ctx['http'];

  beforeAll(async () => {
    ({ app, http } = await createTestApp());
  });
  afterAll(() => app.close());

  it('is public and reports api, database and email without config details', async () => {
    const res = await http().get('/health').expect(200);
    const body = res.body as {
      success: boolean;
      data: Record<string, unknown>;
    };
    expect(body.success).toBe(true);
    expect(body.data).toMatchObject({
      // tests use a capturing mailer → emails are not delivered → degraded
      status: 'degraded',
      checks: {
        api: { status: 'operational' },
        database: { status: 'operational', latencyMs: expect.any(Number) },
        email: { status: 'degraded', delivery: 'log' },
      },
    });
    expect(typeof body.data.checkedAt).toBe('string');
    expect(body.data.uptimeS).toEqual(expect.any(Number));
    const raw = JSON.stringify(body.data);
    expect(raw).not.toMatch(/postgres|smtp\.|password|localhost/i);
  });
});
