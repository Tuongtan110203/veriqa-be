import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import { CapturingMailer, createTestApp, type ErrorBody } from './test-app';

type Ctx = Awaited<ReturnType<typeof createTestApp>>;
type Member = { userId: string; role: string; name: string };
type Workspace = { id: string; name: string; slug: string; role: string };

describe('Workspaces, members & invitations (e2e)', () => {
  let app: INestApplication<App>;
  let mailer: CapturingMailer;
  let http: Ctx['http'];
  let reset: Ctx['reset'];
  let signUp: Ctx['signUp'];

  beforeAll(async () => {
    ({ app, mailer, http, reset, signUp } = await createTestApp());
  });
  beforeEach(() => reset());
  afterAll(() => app.close());

  /** Owner invites `email` as `role`; the invitee (already signed up) accepts. */
  async function addMember(
    owner: { cookie: string; workspaceId: string },
    name: string,
    email: string,
    role: string,
  ) {
    const user = await signUp(name, email);
    await http()
      .post(`/workspaces/${owner.workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .send({ email, role })
      .expect(201);
    await http()
      .post('/invitations/accept')
      .set('Cookie', user.cookie)
      .send({ token: mailer.lastLinkToken(email) })
      .expect(200);
    return user;
  }

  describe('workspaces', () => {
    it('lists, creates (caller = owner), reads and updates', async () => {
      const linh = await signUp('Linh', 'linh@aurora.dev', 'Aurora Labs');
      const created = await http()
        .post('/workspaces')
        .set('Cookie', linh.cookie)
        .send({ name: 'Đội QA', color: '#3987e5' })
        .expect(201);
      expect(created.body.data).toMatchObject({
        name: 'Đội QA',
        slug: 'doi-qa',
        role: 'owner',
      });

      const list = await http()
        .get('/workspaces')
        .set('Cookie', linh.cookie)
        .expect(200);
      expect((list.body.data as Workspace[]).map((w) => w.name)).toEqual([
        'Aurora Labs',
        'Đội QA',
      ]);

      const updated = await http()
        .patch(`/workspaces/${linh.workspaceId}`)
        .set('Cookie', linh.cookie)
        .send({ name: 'Aurora Labs VN' })
        .expect(200);
      expect(updated.body.data).toMatchObject({
        name: 'Aurora Labs VN',
        slug: 'aurora-labs',
        role: 'owner',
      });
    });

    it('hides workspaces from non-members (404) and needs a session', async () => {
      const linh = await signUp('Linh', 'linh@aurora.dev');
      const bao = await signUp('Bao', 'bao@aurora.dev');
      const res = await http()
        .get(`/workspaces/${linh.workspaceId}`)
        .set('Cookie', bao.cookie)
        .expect(404);
      expect((res.body as ErrorBody).error.code).toBe('WORKSPACE_NOT_FOUND');
      await http()
        .get(`/workspaces/not-a-uuid`)
        .set('Cookie', bao.cookie)
        .expect(404);
      await http().get('/workspaces').expect(401);
    });

    it('enforces roles: member cannot rename, only the owner can delete', async () => {
      const linh = await signUp('Linh', 'linh@aurora.dev');
      const bao = await addMember(linh, 'Bao', 'bao@aurora.dev', 'admin');
      const ha = await addMember(linh, 'Ha', 'ha@aurora.dev', 'member');

      const denied = await http()
        .patch(`/workspaces/${linh.workspaceId}`)
        .set('Cookie', ha.cookie)
        .send({ name: 'Nope' })
        .expect(403);
      expect((denied.body as ErrorBody).error.code).toBe('INSUFFICIENT_ROLE');
      await http()
        .delete(`/workspaces/${linh.workspaceId}`)
        .set('Cookie', bao.cookie)
        .expect(403);
      await http()
        .delete(`/workspaces/${linh.workspaceId}`)
        .set('Cookie', linh.cookie)
        .expect(204);
      await http()
        .get(`/workspaces/${linh.workspaceId}`)
        .set('Cookie', linh.cookie)
        .expect(404);
    });
  });

  describe('invitations', () => {
    it('invite → preview → accept as the invited email; the link works once', async () => {
      const linh = await signUp('Linh', 'linh@aurora.dev', 'Aurora Labs');
      await http()
        .post(`/workspaces/${linh.workspaceId}/invitations`)
        .set('Cookie', linh.cookie)
        .send({ email: 'Bao@Aurora.dev', role: 'member' })
        .expect(201);
      const token = mailer.lastLinkToken('bao@aurora.dev');

      const pending = await http()
        .get(`/workspaces/${linh.workspaceId}/invitations`)
        .set('Cookie', linh.cookie)
        .expect(200);
      expect(pending.body.data).toEqual([
        expect.objectContaining({ email: 'bao@aurora.dev', role: 'member' }),
      ]);

      const preview = await http()
        .post('/invitations/check')
        .send({ token })
        .expect(200);
      expect(preview.body.data).toMatchObject({
        workspaceName: 'Aurora Labs',
        invitedBy: 'Linh',
        role: 'member',
      });

      const ha = await signUp('Ha', 'ha@aurora.dev');
      const mismatch = await http()
        .post('/invitations/accept')
        .set('Cookie', ha.cookie)
        .send({ token })
        .expect(403);
      expect((mismatch.body as ErrorBody).error.code).toBe(
        'INVITATION_EMAIL_MISMATCH',
      );

      const bao = await signUp('Bao', 'bao@aurora.dev');
      await http()
        .post('/invitations/accept')
        .set('Cookie', bao.cookie)
        .send({ token })
        .expect(200);
      await http()
        .get(`/workspaces/${linh.workspaceId}`)
        .set('Cookie', bao.cookie)
        .expect(200);
      await http()
        .post('/invitations/accept')
        .set('Cookie', bao.cookie)
        .send({ token })
        .expect(400);
    });

    it('admins cannot invite admins; existing members get ALREADY_MEMBER; revoke works', async () => {
      const linh = await signUp('Linh', 'linh@aurora.dev');
      const bao = await addMember(linh, 'Bao', 'bao@aurora.dev', 'admin');
      const ws = `/workspaces/${linh.workspaceId}/invitations`;

      const tooHigh = await http()
        .post(ws)
        .set('Cookie', bao.cookie)
        .send({ email: 'x@aurora.dev', role: 'admin' })
        .expect(403);
      expect((tooHigh.body as ErrorBody).error.code).toBe(
        'CANNOT_MANAGE_MEMBER',
      );
      const dup = await http()
        .post(ws)
        .set('Cookie', linh.cookie)
        .send({ email: 'bao@aurora.dev' })
        .expect(409);
      expect((dup.body as ErrorBody).error.code).toBe('ALREADY_MEMBER');

      const inv = await http()
        .post(ws)
        .set('Cookie', bao.cookie)
        .send({ email: 'ha@aurora.dev' })
        .expect(201);
      const token = mailer.lastLinkToken('ha@aurora.dev');
      await http()
        .delete(`${ws}/${(inv.body.data as { id: string }).id}`)
        .set('Cookie', bao.cookie)
        .expect(204);
      await http().post('/invitations/check').send({ token }).expect(400);
    });

    describe('sign up from an invitation link', () => {
      const PASSWORD = 'Sup3r-secret';
      async function invite(email: string, role = 'member') {
        const linh = await signUp('Linh', 'linh@aurora.dev', 'Aurora Labs');
        await http()
          .post(`/workspaces/${linh.workspaceId}/invitations`)
          .set('Cookie', linh.cookie)
          .send({ email, role })
          .expect(201);
        return { linh, token: mailer.lastLinkToken(email.toLowerCase()) };
      }

      it('takes over an unverified sign-up of the same email (the link proves ownership)', async () => {
        await http()
          .post('/auth/register')
          .send({
            name: 'Bao old',
            email: 'bao@aurora.dev',
            password: PASSWORD,
          })
          .expect(201); // left at the code step
        const { linh, token } = await invite('bao@aurora.dev');
        const res = await http()
          .post('/auth/register')
          .send({
            name: 'Bao',
            email: 'bao@aurora.dev',
            password: 'N3w-secret!',
            invitationToken: token,
          })
          .expect(201);
        expect(res.body.data).toMatchObject({
          verificationRequired: false,
          workspaceId: linh.workspaceId,
          user: { email: 'bao@aurora.dev', name: 'Bao' },
        });
        await http()
          .post('/auth/login')
          .send({ email: 'bao@aurora.dev', password: 'N3w-secret!' })
          .expect(200);
      });

      it('joins the inviting workspace (no own workspace), verified and signed in, no code email', async () => {
        const { linh, token } = await invite('bao@aurora.dev', 'viewer');
        const sent = mailer.sent.length;

        const res = await http()
          .post('/auth/register')
          .send({
            name: 'Bao',
            email: ' Bao@Aurora.dev ',
            password: PASSWORD,
            invitationToken: token,
          })
          .expect(201);
        expect(res.body.data).toMatchObject({
          verificationRequired: false,
          workspaceId: linh.workspaceId,
          user: { email: 'bao@aurora.dev', name: 'Bao' },
        });
        expect(res.body.data.session).toBeUndefined(); // the token only travels in the cookie
        expect(mailer.sent.length).toBe(sent); // no OTP email

        const cookie = ([] as string[])
          .concat(res.headers['set-cookie'] ?? [])
          .find((c) => c.startsWith('veriqa_session='))!
          .split(';')[0];
        const me = await http().get('/me').set('Cookie', cookie).expect(200);
        expect(me.body.data.user.emailVerifiedAt).not.toBeNull();
        expect(me.body.data.workspaces).toEqual([
          expect.objectContaining({ id: linh.workspaceId, role: 'viewer' }),
        ]);

        // the link is used up; the account can sign in normally
        await http().post('/invitations/check').send({ token }).expect(400);
        await http()
          .post('/auth/login')
          .send({ email: 'bao@aurora.dev', password: PASSWORD })
          .expect(200);
      });

      it('rejects another email, a used/invalid token, and an email that already has an account', async () => {
        const { token } = await invite('bao@aurora.dev');

        const other = await http()
          .post('/auth/register')
          .send({
            name: 'Ha',
            email: 'ha@aurora.dev',
            password: PASSWORD,
            invitationToken: token,
          })
          .expect(403);
        expect((other.body as ErrorBody).error.code).toBe(
          'INVITATION_EMAIL_MISMATCH',
        );

        const bogus = await http()
          .post('/auth/register')
          .send({
            name: 'Bao',
            email: 'bao@aurora.dev',
            password: PASSWORD,
            invitationToken: 'x'.repeat(43),
          })
          .expect(400);
        expect((bogus.body as ErrorBody).error.code).toBe('INVITATION_INVALID');

        await signUp('Bao', 'bao@aurora.dev'); // signed up on their own meanwhile
        const taken = await http()
          .post('/auth/register')
          .send({
            name: 'Bao',
            email: 'bao@aurora.dev',
            password: PASSWORD,
            invitationToken: token,
          })
          .expect(409);
        expect((taken.body as ErrorBody).error.code).toBe('EMAIL_TAKEN');
      });

      it('without an invitation the workspace is optional, but a given name is still validated', async () => {
        await http()
          .post('/auth/register')
          .send({ name: 'Bao', email: 'bao@aurora.dev', password: PASSWORD })
          .expect(201);
        const res = await http()
          .post('/auth/register')
          .send({
            name: 'Ha',
            email: 'ha@aurora.dev',
            password: PASSWORD,
            workspace: 'A',
          })
          .expect(400);
        expect(res.body.error).toMatchObject({
          code: 'VALIDATION_FAILED',
          details: { workspace: expect.arrayContaining([expect.any(String)]) },
        });
      });
    });
  });

  describe('members', () => {
    it('lists members; role changes and removals only go downwards', async () => {
      const linh = await signUp('Linh', 'linh@aurora.dev');
      const bao = await addMember(linh, 'Bao', 'bao@aurora.dev', 'admin');
      const ha = await addMember(linh, 'Ha', 'ha@aurora.dev', 'member');
      const members = `/workspaces/${linh.workspaceId}/members`;

      const list = await http()
        .get(members)
        .set('Cookie', ha.cookie)
        .expect(200);
      expect((list.body.data as Member[]).map((m) => [m.name, m.role])).toEqual(
        [
          ['Linh', 'owner'],
          ['Bao', 'admin'],
          ['Ha', 'member'],
        ],
      );

      // admin: member → viewer ok; can't promote to admin; can't touch the owner
      await http()
        .patch(`${members}/${ha.userId}`)
        .set('Cookie', bao.cookie)
        .send({ role: 'viewer' })
        .expect(200);
      await http()
        .patch(`${members}/${ha.userId}`)
        .set('Cookie', bao.cookie)
        .send({ role: 'admin' })
        .expect(403);
      await http()
        .patch(`${members}/${linh.userId}`)
        .set('Cookie', bao.cookie)
        .send({ role: 'viewer' })
        .expect(403);
      await http()
        .patch(`${members}/${ha.userId}`)
        .set('Cookie', bao.cookie)
        .send({ role: 'owner' })
        .expect(400);

      // owner removes the admin; the viewer leaves; the owner can't leave
      await http()
        .delete(`${members}/${bao.userId}`)
        .set('Cookie', linh.cookie)
        .expect(204);
      await http()
        .delete(`${members}/${ha.userId}`)
        .set('Cookie', ha.cookie)
        .expect(204);
      const leave = await http()
        .delete(`${members}/${linh.userId}`)
        .set('Cookie', linh.cookie)
        .expect(400);
      expect((leave.body as ErrorBody).error.code).toBe('OWNER_CANNOT_LEAVE');
      await http()
        .get(`/workspaces/${linh.workspaceId}`)
        .set('Cookie', ha.cookie)
        .expect(404);
    });
  });
});
