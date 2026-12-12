import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import { createTestApp } from './test-app';

type Ctx = Awaited<ReturnType<typeof createTestApp>>;

describe('Health (e2e)', () => {
  let app: INestApplication<App>;
  let http: Ctx['http'];
  let captured: Ctx['mailer'];

  beforeAll(async () => {
    ({ app, http, mailer: captured } = await createTestApp());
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

  it('reports mail as down when the server cannot be signed in to, and asks it only once', async () => {
    const mailer = captured as unknown as {
      delivers: boolean;
      reachable: () => Promise<boolean>;
    };
    let asked = 0;
    mailer.delivers = true;
    mailer.reachable = () => {
      asked++;
      return Promise.resolve(false);
    };
    for (let n = 0; n < 2; n++) {
      const res = await http().get('/health').expect(200);
      expect(res.body.data).toMatchObject({
        status: 'degraded',
        checks: { email: { status: 'down', delivery: 'smtp' } },
      });
    }
    expect(asked).toBe(1);
  });
});
