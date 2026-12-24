import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import { parseOrigins } from '../src/common/http/origins';
import { createTestApp, type ErrorBody, TEST_PASSWORD } from './test-app';

type Ctx = Awaited<ReturnType<typeof createTestApp>>;

const SITE = 'https://veriqa.example';
const PREVIEW = 'https://veriqa-fe.vercel.example';
const EVIL = 'https://evil.example';

/** CORS_ORIGIN may list several FE origins; a signed-in write from any other page is refused. */
describe('Allowed origins + cross-site writes (e2e)', () => {
  const before = { cors: process.env.CORS_ORIGIN, api: process.env.API_URL };
  let app: INestApplication<App>;
  let http: Ctx['http'];
  let reset: Ctx['reset'];
  let signUp: Ctx['signUp'];

  beforeAll(async () => {
    process.env.CORS_ORIGIN = ` ${SITE}/ , ${PREVIEW},`;
    process.env.API_URL = 'https://api.veriqa.example';
    ({ app, http, reset, signUp } = await createTestApp());
  });
  beforeEach(() => reset());
  afterAll(async () => {
    await app.close();
    for (const [key, value] of [
      ['CORS_ORIGIN', before.cors],
      ['API_URL', before.api],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('parses a comma list (spaces, trailing slashes and blanks dropped)', () => {
    expect(parseOrigins(` ${SITE}/ , ${PREVIEW},`)).toEqual([SITE, PREVIEW]);
    expect(parseOrigins(undefined)).toEqual([]);
  });

  it.each([SITE, PREVIEW])(
    'answers CORS for %s with credentials',
    async (origin) => {
      const res = await http()
        .options('/auth/login')
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'POST')
        .expect(204);
      expect(res.headers['access-control-allow-origin']).toBe(origin);
      expect(res.headers['access-control-allow-credentials']).toBe('true');
    },
  );

  it('gives no CORS header to an origin not listed', async () => {
    const res = await http()
      .options('/auth/login')
      .set('Origin', EVIL)
      .set('Access-Control-Request-Method', 'POST');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('signs in from the preview domain', async () => {
    await signUp('Linh', 'linh@aurora.dev', 'Aurora Labs');
    const res = await http()
      .post('/auth/login')
      .set('Origin', PREVIEW)
      .send({ email: 'linh@aurora.dev', password: TEST_PASSWORD })
      .expect(200);
    expect(res.headers['access-control-allow-origin']).toBe(PREVIEW);
  });

  it('refuses a signed-in write from an untrusted page, and changes nothing', async () => {
    const linh = await signUp('Linh', 'linh@aurora.dev', 'Aurora Labs');
    const res = await http()
      .patch('/me')
      .set('Cookie', linh.cookie)
      .set('Origin', EVIL)
      .send({ name: 'Hacked' })
      .expect(403);
    expect((res.body as ErrorBody).error.code).toBe('CROSS_SITE_REQUEST');
    // "null" is what sandboxed frames and file pages send
    await http()
      .post('/auth/logout')
      .set('Cookie', linh.cookie)
      .set('Origin', 'null')
      .expect(403);
    const me = await http().get('/me').set('Cookie', linh.cookie).expect(200);
    expect(
      (me.body as { data: { user: { name: string } } }).data.user.name,
    ).toBe('Linh');
  });

  it('lets reads, trusted pages, cookie-less calls and calls without Origin through', async () => {
    const linh = await signUp('Linh', 'linh@aurora.dev', 'Aurora Labs');
    // reading is not a write
    await http()
      .get('/me')
      .set('Cookie', linh.cookie)
      .set('Origin', EVIL)
      .expect(200);
    // listed FE origins and the API's own pages (OAuth consent form)
    for (const origin of [PREVIEW, SITE, 'https://api.veriqa.example']) {
      await http()
        .patch('/me')
        .set('Cookie', linh.cookie)
        .set('Origin', origin)
        .send({ name: 'Linh' })
        .expect(200);
    }
    // a server-to-server call has no Origin
    await http()
      .patch('/me')
      .set('Cookie', linh.cookie)
      .send({ name: 'Linh' })
      .expect(200);
    // no Veriqa cookie: the guard stays out of the way (the route answers 401 itself)
    await http()
      .patch('/me')
      .set('Origin', EVIL)
      .send({ name: 'x' })
      .expect(401);
  });
});
