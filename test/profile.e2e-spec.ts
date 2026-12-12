import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import {
  createTestApp,
  type ErrorBody,
  sessionCookie,
  TEST_PASSWORD,
} from './test-app';

type Ctx = Awaited<ReturnType<typeof createTestApp>>;
type Profile = {
  name: string;
  locale: string;
  theme: string;
  color: string | null;
  hasPassword: boolean;
};

describe('Profile /me (e2e)', () => {
  let app: INestApplication<App>;
  let http: Ctx['http'];
  let reset: Ctx['reset'];
  let signUp: Ctx['signUp'];

  beforeAll(async () => {
    ({ app, http, reset, signUp } = await createTestApp());
  });
  beforeEach(() => reset());
  afterAll(() => app.close());

  it('returns my profile + workspaces and never the password hash', async () => {
    const linh = await signUp('Linh', 'linh@aurora.dev', 'Aurora Labs');
    const res = await http().get('/me').set('Cookie', linh.cookie).expect(200);
    const body = res.body.data as {
      user: Profile & Record<string, unknown>;
      workspaces: { name: string }[];
    };
    expect(body.user).toMatchObject({
      name: 'Linh',
      locale: 'en',
      theme: 'system',
      hasPassword: true,
    });
    expect(body.user).not.toHaveProperty('passwordHash');
    expect(body.workspaces.map((w) => w.name)).toEqual(['Aurora Labs']);
  });

  describe('avatar', () => {
    const png = (base64Chars: number) =>
      'data:image/png;base64,' + 'A'.repeat(base64Chars);

    it('accepts an uploaded image (data URL) and an https URL, shows it to teammates, and removes it with null', async () => {
      const linh = await signUp('Linh', 'linh@aurora.dev');
      const image = png(120_000); // > Express' default 100 KB body limit
      const up = await http()
        .patch('/me')
        .set('Cookie', linh.cookie)
        .send({ avatarUrl: image })
        .expect(200);
      expect(up.body.data.avatarUrl).toBe(image);

      const members = await http()
        .get(`/workspaces/${linh.workspaceId}/members`)
        .set('Cookie', linh.cookie)
        .expect(200);
      expect(members.body.data[0].avatarUrl).toBe(image);

      await http()
        .patch('/me')
        .set('Cookie', linh.cookie)
        .send({ avatarUrl: 'https://cdn.example.com/a.png' })
        .expect(200);
      const cleared = await http()
        .patch('/me')
        .set('Cookie', linh.cookie)
        .send({ avatarUrl: null })
        .expect(200);
      expect(cleared.body.data.avatarUrl).toBeNull();
    });

    it.each([
      [
        'too large (BVA: max + 1)',
        png(200_001 - 'data:image/png;base64,'.length),
      ],
      ['not an image type', 'data:text/html;base64,PHNjcmlwdD4='],
      ['svg (script risk)', 'data:image/svg+xml;base64,PHN2Zz4='],
      ['javascript: url', 'javascript:alert(1)'],
      ['relative url', '/avatar.png'],
    ])('rejects %s with VALIDATION_FAILED', async (_, avatarUrl) => {
      const linh = await signUp('Linh', 'linh@aurora.dev');
      const res = await http()
        .patch('/me')
        .set('Cookie', linh.cookie)
        .send({ avatarUrl })
        .expect(400);
      expect((res.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.details).toHaveProperty('avatarUrl');
    });

    it('accepts exactly the size limit (BVA: max)', async () => {
      const linh = await signUp('Linh', 'linh@aurora.dev');
      await http()
        .patch('/me')
        .set('Cookie', linh.cookie)
        .send({ avatarUrl: png(200_000 - 'data:image/png;base64,'.length) })
        .expect(200);
    });
  });

  it('updates name, colour, language and theme; rejects bad values', async () => {
    const linh = await signUp('Linh', 'linh@aurora.dev');
    const res = await http()
      .patch('/me')
      .set('Cookie', linh.cookie)
      .send({
        name: 'Linh Nguyen',
        color: '#8b7cf6',
        locale: 'vi',
        theme: 'dark',
      })
      .expect(200);
    expect(res.body.data).toMatchObject({
      name: 'Linh Nguyen',
      color: '#8b7cf6',
      locale: 'vi',
      theme: 'dark',
    });
    await http()
      .patch('/me')
      .set('Cookie', linh.cookie)
      .send({ theme: 'neon' })
      .expect(400);
    await http()
      .patch('/me')
      .set('Cookie', linh.cookie)
      .send({ email: 'x@y.z' })
      .expect(400);
  });

  it('changes the password: checks the current one, keeps this device, signs out others', async () => {
    const linh = await signUp('Linh', 'linh@aurora.dev');
    const other = sessionCookie(
      await http()
        .post('/auth/login')
        .send({ email: 'linh@aurora.dev', password: TEST_PASSWORD })
        .expect(200),
    );

    const wrong = await http()
      .put('/me/password')
      .set('Cookie', linh.cookie)
      .send({ currentPassword: 'Wrong-pass1', newPassword: 'N3w-secret!' })
      .expect(400);
    expect((wrong.body as ErrorBody).error.code).toBe(
      'CURRENT_PASSWORD_INVALID',
    );
    await http()
      .put('/me/password')
      .set('Cookie', linh.cookie)
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'weak' })
      .expect(400);

    await http()
      .put('/me/password')
      .set('Cookie', linh.cookie)
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'N3w-secret!' })
      .expect(200);

    await http().get('/me').set('Cookie', linh.cookie).expect(200);
    await http().get('/me').set('Cookie', other).expect(401);
    await http()
      .post('/auth/login')
      .send({ email: 'linh@aurora.dev', password: 'N3w-secret!' })
      .expect(200);
  });
});
