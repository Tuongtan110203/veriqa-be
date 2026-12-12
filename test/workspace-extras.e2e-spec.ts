import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import { sniffImage } from '../src/modules/workspaces/services/workspace-logo.service';
import { CapturingMailer, createTestApp, type ErrorBody } from './test-app';

type Ctx = Awaited<ReturnType<typeof createTestApp>>;
type User = { cookie: string; userId: string; workspaceId: string };
type Ws = { id: string; logoUrl: string | null; role: string };

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

describe('sniffImage', () => {
  it('recognises PNG / JPEG / WebP by their bytes, nothing else', () => {
    expect(sniffImage(PNG)?.type).toBe('image/png');
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))?.type).toBe(
      'image/jpeg',
    );
    expect(
      sniffImage(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1'))?.type,
    ).toBe('image/webp');
    expect(
      sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')),
    ).toBeNull();
    expect(sniffImage(Buffer.alloc(0))).toBeNull();
  });
});

describe('Workspace logo, invite link, profile time zone (e2e)', () => {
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

  async function addMember(
    owner: User,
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

  it('admins upload / replace / remove the logo; members see it; others get 404', async () => {
    const owner = await signUp('Linh', 'linh@aurora.dev');
    const ws = `/workspaces/${owner.workspaceId}`;
    const member = await addMember(owner, 'Bao', 'bao@aurora.dev', 'member');

    const first = await http()
      .put(`${ws}/logo`)
      .set('Cookie', owner.cookie)
      .attach('file', PNG, 'logo.png')
      .expect(200);
    const a = first.body.data as Ws;
    expect(a.logoUrl).toMatch(
      new RegExp(
        `^/workspaces/${owner.workspaceId}/logo\\?v=logo-[0-9a-f-]+\\.png$`,
      ),
    );
    expect(a).not.toHaveProperty('logoKey');

    // switcher list + details carry the same url
    const list = (
      await http().get('/workspaces').set('Cookie', member.cookie).expect(200)
    ).body.data as Ws[];
    expect(list.find((w) => w.id === owner.workspaceId)?.logoUrl).toBe(
      a.logoUrl,
    );
    const detail = (
      await http().get(ws).set('Cookie', member.cookie).expect(200)
    ).body.data as Ws;
    expect(detail.logoUrl).toBe(a.logoUrl);

    const img = await http()
      .get(a.logoUrl!)
      .set('Cookie', member.cookie)
      .buffer(true)
      .expect(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(img.body as Buffer, PNG)).toBe(0);

    // replacing changes the url (cache busting)
    const b = (
      await http()
        .put(`${ws}/logo`)
        .set('Cookie', owner.cookie)
        .attach('file', PNG, 'x.png')
        .expect(200)
    ).body.data as Ws;
    expect(b.logoUrl).not.toBe(a.logoUrl);

    const err = async (res: Promise<{ body: unknown }>) =>
      ((await res).body as ErrorBody).error.code;
    expect(
      await err(
        http()
          .put(`${ws}/logo`)
          .set('Cookie', member.cookie)
          .attach('file', PNG, 'l.png')
          .expect(403),
      ),
    ).toBe('INSUFFICIENT_ROLE');
    expect(
      await err(
        http()
          .put(`${ws}/logo`)
          .set('Cookie', owner.cookie)
          .attach('file', Buffer.from('<svg onload="alert(1)"/>'), 'evil.png')
          .expect(400),
      ),
    ).toBe('UNSUPPORTED_IMAGE');
    expect(
      await err(
        http().put(`${ws}/logo`).set('Cookie', owner.cookie).expect(400),
      ),
    ).toBe('FILE_REQUIRED');
    const stranger = await signUp('Eve', 'eve@evil.dev');
    await http().get(`${ws}/logo`).set('Cookie', stranger.cookie).expect(404);

    const removed = (
      await http().delete(`${ws}/logo`).set('Cookie', owner.cookie).expect(200)
    ).body.data as Ws;
    expect(removed.logoUrl).toBeNull();
    expect(
      await err(
        http().get(`${ws}/logo`).set('Cookie', owner.cookie).expect(404),
      ),
    ).toBe('LOGO_NOT_FOUND');
  });

  it('inviting returns the link once (to share when mail is filtered); it works like the emailed one', async () => {
    const owner = await signUp('Linh', 'linh@aurora.dev');
    const res = await http()
      .post(`/workspaces/${owner.workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .send({ email: 'student@example.edu.vn', role: 'member' })
      .expect(201);
    const { inviteUrl } = res.body.data as { inviteUrl: string };
    const token = decodeURIComponent(/token=([^&]+)/.exec(inviteUrl)![1]);
    expect(token).toBe(mailer.lastLinkToken('student@example.edu.vn'));
    await http().post('/invitations/check').send({ token }).expect(200);
    // the open list never exposes links
    const open = (
      await http()
        .get(`/workspaces/${owner.workspaceId}/invitations`)
        .set('Cookie', owner.cookie)
        .expect(200)
    ).body.data as object[];
    expect(JSON.stringify(open)).not.toContain('token=');
  });

  it('stores the time zone (IANA), clears it with null, rejects junk', async () => {
    const u = await signUp('Linh', 'linh@aurora.dev');
    const set = (
      await http()
        .patch('/me')
        .set('Cookie', u.cookie)
        .send({ timezone: 'Asia/Ho_Chi_Minh' })
        .expect(200)
    ).body.data as { timezone: string | null };
    expect(set.timezone).toBe('Asia/Ho_Chi_Minh');
    const me = (await http().get('/me').set('Cookie', u.cookie).expect(200))
      .body.data as { user: { timezone: string | null } };
    expect(me.user.timezone).toBe('Asia/Ho_Chi_Minh');
    const bad = await http()
      .patch('/me')
      .set('Cookie', u.cookie)
      .send({ timezone: 'Mars/Olympus' })
      .expect(400);
    expect(Object.keys((bad.body as ErrorBody).error.details!)).toEqual([
      'timezone',
    ]);
    const cleared = (
      await http()
        .patch('/me')
        .set('Cookie', u.cookie)
        .send({ timezone: null })
        .expect(200)
    ).body.data as {
      timezone: string | null;
    };
    expect(cleared.timezone).toBeNull();
  });
});
