import { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types';
import type { Database } from '../src/db/database.module';
import { CapturingMailer, createTestApp } from './test-app';

type ErrorBody = {
  success: false;
  error: { code: string; message: string; details?: Record<string, unknown> };
};
type MeBody = {
  user: { email: string; name: string; emailVerifiedAt: string | null };
  workspaces: { name: string; slug: string; role: string; plan: string }[];
};

const linh = {
  name: 'Linh Nguyen',
  email: 'linh@aurora.dev',
  workspace: 'Aurora Labs',
  password: 'Sup3r-secret',
};

/** "veriqa_session=…" from a response, ready to send back as a Cookie header. */
function sessionCookie(res: request.Response): string {
  const raw = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const cookie = raw.find((c) => c.startsWith('veriqa_session='));
  if (!cookie) throw new Error('no session cookie set');
  return cookie.split(';')[0];
}

describe('Auth (e2e)', () => {
  let app: INestApplication<App>;
  let mailer: CapturingMailer;
  let reset: () => Promise<void>;
  let db: Database;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, mailer, reset, db } = await createTestApp());
  });
  beforeEach(() => reset());
  afterAll(() => app.close());

  /** register → verify with the emailed code → signed-in cookie */
  async function registerAndVerify() {
    await http().post('/auth/register').send(linh).expect(201);
    const res = await http()
      .post('/auth/verify-email')
      .send({ email: linh.email, code: mailer.lastCode(linh.email) })
      .expect(200);
    return sessionCookie(res);
  }

  describe('register', () => {
    it('creates the account + owned workspace and emails a 6-digit code', async () => {
      const res = await http()
        .post('/auth/register')
        .send({ ...linh, email: '  Linh@Aurora.dev ' })
        .expect(201);
      expect(res.body.data).toEqual({
        email: linh.email,
        verificationRequired: true,
        resendAfter: 30,
      });
      expect(mailer.lastCode(linh.email)).toMatch(/^\d{6}$/);
      expect(res.headers['set-cookie']).toBeUndefined(); // no session before verification
    });

    it('the code email has an HTML part with the code, and user input is escaped', async () => {
      await http()
        .post('/auth/register')
        .send({ ...linh, name: 'Linh <b>bold</b>' })
        .expect(201);
      const mail = mailer.last(linh.email)!;
      const code = mailer.lastCode(linh.email);
      expect(mail.html).toContain(code);
      expect(mail.html).toContain('Linh &lt;b&gt;bold&lt;/b&gt;');
      expect(mail.html).not.toContain('<b>bold</b>');
      expect(mail.html).toContain('/privacy');
      expect(mail.text).toContain(code);
    });

    it('rejects an email whose account is verified with EMAIL_TAKEN', async () => {
      await registerAndVerify();
      const res = await http()
        .post('/auth/register')
        .send({ ...linh, email: 'LINH@aurora.dev' })
        .expect(409);
      expect((res.body as ErrorBody).error.code).toBe('EMAIL_TAKEN');
    });

    it('signing up again before verifying sends a new code; the latest password wins', async () => {
      await http().post('/auth/register').send(linh).expect(201);
      const first = mailer.lastCode(linh.email);
      expect(mailer.sent.filter((m) => m.to === linh.email)).toHaveLength(1);

      // Within the 30 s cooldown: accepted, no second email, the first code still works later.
      await http()
        .post('/auth/register')
        .send({ ...linh, name: 'Linh N.' })
        .expect(201);
      expect(mailer.sent.filter((m) => m.to === linh.email)).toHaveLength(1);

      // After the cooldown: a fresh code goes out and replaces the old one.
      await db.execute(
        sql`update verification_tokens set created_at = now() - interval '1 minute'`,
      );
      const newPassword = 'An0ther-secret';
      await http()
        .post('/auth/register')
        .send({ ...linh, name: 'Linh Tran', password: newPassword })
        .expect(201);
      const sent = mailer.sent.filter((m) => m.to === linh.email);
      expect(sent).toHaveLength(2);
      const second = mailer.lastCode(linh.email);
      if (second !== first)
        await http()
          .post('/auth/verify-email')
          .send({ email: linh.email, code: first })
          .expect(400);
      await http()
        .post('/auth/verify-email')
        .send({ email: linh.email, code: second })
        .expect(200);

      // One account, with the details from the last sign-up.
      const login = await http()
        .post('/auth/login')
        .send({ email: linh.email, password: newPassword })
        .expect(200);
      expect(login.body.data.user).toMatchObject({ name: 'Linh Tran' });
      await http()
        .post('/auth/login')
        .send({ email: linh.email, password: linh.password })
        .expect(401);
    });

    it('validates input (weak password, bad email, unknown fields)', async () => {
      const weak = await http()
        .post('/auth/register')
        .send({ ...linh, password: 'passwordxyz' })
        .expect(400);
      expect(weak.body).toMatchObject({
        success: false,
        error: {
          code: 'VALIDATION_FAILED',
          details: { password: [expect.stringContaining('too weak')] },
        },
      });
      // strong but 9 characters: the minimum is 10
      const short = await http()
        .post('/auth/register')
        .send({ ...linh, password: 'Ab1!cdefg' })
        .expect(400);
      expect(short.body.error.details.password).toEqual([
        'Password must be at least 10 characters.',
      ]);
      await http()
        .post('/auth/register')
        .send({ ...linh, email: 'not-an-email' })
        .expect(400);
      await http()
        .post('/auth/register')
        .send({ ...linh, role: 'admin' })
        .expect(400);
    });
  });

  describe('verify email', () => {
    it('signs in with the right code and /me returns the owner workspace', async () => {
      const cookie = await registerAndVerify();
      const me = await http().get('/me').set('Cookie', cookie).expect(200);
      const body = me.body.data as MeBody;
      expect(body.user).toMatchObject({ email: linh.email, name: linh.name });
      expect(body.user.emailVerifiedAt).not.toBeNull();
      expect(body.workspaces).toEqual([
        expect.objectContaining({
          name: 'Aurora Labs',
          slug: 'aurora-labs',
          role: 'owner',
          plan: 'free',
        }),
      ]);
    });

    it('sign-up without a workspace: verified user has none, then creates one (onboarding)', async () => {
      const { workspace: _omit, ...noWorkspace } = linh;
      void _omit;
      await http().post('/auth/register').send(noWorkspace).expect(201);
      const verified = await http()
        .post('/auth/verify-email')
        .send({ email: linh.email, code: mailer.lastCode(linh.email) })
        .expect(200);
      const cookie = sessionCookie(verified);
      const me = await http().get('/me').set('Cookie', cookie).expect(200);
      expect((me.body.data as MeBody).workspaces).toEqual([]);

      const bad = await http()
        .post('/workspaces')
        .set('Cookie', cookie)
        .send({ name: 'A' })
        .expect(400);
      expect((bad.body as ErrorBody).error.details).toHaveProperty('name');
      await http()
        .post('/workspaces')
        .set('Cookie', cookie)
        .send({ name: 'Aurora Labs' })
        .expect(201);
      const after = await http().get('/me').set('Cookie', cookie).expect(200);
      expect((after.body.data as MeBody).workspaces).toEqual([
        expect.objectContaining({ name: 'Aurora Labs', role: 'owner' }),
      ]);
    });

    it('rejects a wrong code, and burns the code after 5 wrong attempts', async () => {
      await http().post('/auth/register').send(linh).expect(201);
      const code = mailer.lastCode(linh.email);
      const wrong = code === '000000' ? '111111' : '000000';
      for (let i = 0; i < 5; i++) {
        const res = await http()
          .post('/auth/verify-email')
          .send({ email: linh.email, code: wrong })
          .expect(400);
        expect((res.body as ErrorBody).error.code).toBe('INVALID_CODE');
      }
      await http()
        .post('/auth/verify-email')
        .send({ email: linh.email, code })
        .expect(400);
    });

    it('enforces the 30 s resend cooldown', async () => {
      await http().post('/auth/register').send(linh).expect(201);
      const res = await http()
        .post('/auth/verify-email/resend')
        .send({ email: linh.email })
        .expect(429);
      expect(res.body).toMatchObject({
        success: false,
        error: {
          code: 'RESEND_COOLDOWN',
          details: { retryAfter: 30 },
          path: '/auth/verify-email/resend',
        },
      });
    });

    it('resend answers the same for unknown emails', async () => {
      await http()
        .post('/auth/verify-email/resend')
        .send({ email: 'nobody@aurora.dev' })
        .expect(200);
      expect(mailer.sent).toHaveLength(0);
    });
  });

  describe('login / logout', () => {
    it('refuses an unverified account with EMAIL_NOT_VERIFIED', async () => {
      await http().post('/auth/register').send(linh).expect(201);
      const res = await http()
        .post('/auth/login')
        .send({ email: linh.email, password: linh.password })
        .expect(403);
      expect((res.body as ErrorBody).error.code).toBe('EMAIL_NOT_VERIFIED');
    });

    it('rejects wrong password and unknown email the same way', async () => {
      await registerAndVerify();
      const wrongPass = await http()
        .post('/auth/login')
        .send({ email: linh.email, password: 'Wrong-pass1' })
        .expect(401);
      const unknown = await http()
        .post('/auth/login')
        .send({ email: 'ghost@aurora.dev', password: 'Wrong-pass1' })
        .expect(401);
      expect((wrongPass.body as ErrorBody).error.message).toEqual(
        (unknown.body as ErrorBody).error.message,
      );
      expect((wrongPass.body as ErrorBody).error.code).toBe(
        'INVALID_CREDENTIALS',
      );
    });

    it('"keep me signed in" sets a 30-day httpOnly cookie; logout ends the session', async () => {
      await registerAndVerify();
      const login = await http()
        .post('/auth/login')
        .send({ email: linh.email, password: linh.password, remember: true })
        .expect(200);
      const raw = ([] as string[])
        .concat(login.headers['set-cookie'] ?? [])
        .join(';');
      expect(raw).toMatch(/HttpOnly/i);
      expect(raw).toMatch(/SameSite=Lax/i);
      expect(raw).toMatch(/Expires=/i);
      const cookie = sessionCookie(login);

      await http().get('/me').set('Cookie', cookie).expect(200);
      await http().post('/auth/logout').set('Cookie', cookie).expect(204);
      const after = await http().get('/me').set('Cookie', cookie).expect(401);
      expect((after.body as ErrorBody).error.code).toBe('UNAUTHENTICATED');
    });

    it('without "remember" the cookie is a browser-session cookie', async () => {
      await registerAndVerify();
      const login = await http()
        .post('/auth/login')
        .send({ email: linh.email, password: linh.password })
        .expect(200);
      const raw = ([] as string[])
        .concat(login.headers['set-cookie'] ?? [])
        .join(';');
      expect(raw).not.toMatch(/Expires=/i);
    });

    it('one account, one session: a new sign-in signs the other device out', async () => {
      const first = await registerAndVerify();
      await http().get('/me').set('Cookie', first).expect(200);
      const login = await http()
        .post('/auth/login')
        .send({ email: linh.email, password: linh.password })
        .expect(200);
      const second = sessionCookie(login);
      await http().get('/me').set('Cookie', second).expect(200);
      const kicked = await http().get('/me').set('Cookie', first).expect(401);
      expect((kicked.body as ErrorBody).error.code).toBe('UNAUTHENTICATED');
    });

    it('the session cookie is a signed JWT: forged, tampered and alg=none tokens are refused', async () => {
      const cookie = await registerAndVerify();
      const jwt = cookie.split('=')[1].split(';')[0];
      const [head, body, sig] = jwt.split('.');
      expect(JSON.parse(Buffer.from(head, 'base64url').toString())).toEqual({
        alg: 'HS256',
        typ: 'JWT',
      });
      const claims = JSON.parse(
        Buffer.from(body, 'base64url').toString(),
      ) as Record<string, unknown>;
      expect(claims).toMatchObject({
        sub: expect.any(String),
        sid: expect.any(String),
      });
      const enc = (o: unknown) =>
        Buffer.from(JSON.stringify(o)).toString('base64url');
      const send = (t: string) =>
        http().get('/me').set('Cookie', `veriqa_session=${t}`);

      await send(jwt).expect(200);
      await send(
        `${head}.${enc({ ...claims, sub: 'someone-else' })}.${sig}`,
      ).expect(401);
      await send(`${enc({ alg: 'none', typ: 'JWT' })}.${body}.`).expect(401);
      await send(`${head}.${body}.${sig.slice(0, -2)}xx`).expect(401);
      await send(`${head}.${enc({ ...claims, exp: 1 })}.${sig}`).expect(401);
    });

    it('/me needs a session', async () => {
      await http().get('/me').expect(401);
      await http()
        .get('/me')
        .set('Cookie', 'veriqa_session=forged')
        .expect(401);
    });
  });

  describe('forgot / reset password', () => {
    it('answers the same for unknown emails and sends nothing', async () => {
      const res = await http()
        .post('/auth/forgot-password')
        .send({ email: 'ghost@aurora.dev' })
        .expect(200);
      expect(res.body.data).toEqual({ sent: true, resendAfter: 30 });
      expect(mailer.sent).toHaveLength(0);
    });

    it('resets via the emailed link, signs out other sessions, and the link works once', async () => {
      const oldSession = await registerAndVerify();
      await http()
        .post('/auth/forgot-password')
        .send({ email: linh.email })
        .expect(200);
      const token = mailer.lastLinkToken(linh.email);

      const check = await http()
        .post('/auth/reset-password/check')
        .send({ token })
        .expect(200);
      expect(check.body.data).toEqual({
        valid: true,
        email: 'li••@aurora.dev',
      });

      await http()
        .post('/auth/reset-password')
        .send({ token, password: 'N3w-secret!' })
        .expect(200);

      await http().get('/me').set('Cookie', oldSession).expect(401);
      await http()
        .post('/auth/login')
        .send({ email: linh.email, password: linh.password })
        .expect(401);
      await http()
        .post('/auth/login')
        .send({ email: linh.email, password: 'N3w-secret!' })
        .expect(200);

      const reused = await http()
        .post('/auth/reset-password')
        .send({ token, password: 'An0ther-pass' })
        .expect(400);
      expect((reused.body as ErrorBody).error.code).toBe('RESET_TOKEN_INVALID');
    });

    it('rejects an invalid or weak reset', async () => {
      await registerAndVerify();
      await http()
        .post('/auth/forgot-password')
        .send({ email: linh.email })
        .expect(200);
      const token = mailer.lastLinkToken(linh.email);
      await http()
        .post('/auth/reset-password')
        .send({ token, password: 'short' })
        .expect(400);
      const bad = await http()
        .post('/auth/reset-password/check')
        .send({ token: 'x'.repeat(43) })
        .expect(400);
      expect((bad.body as ErrorBody).error.code).toBe('RESET_TOKEN_INVALID');
    });
  });
});
