import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import { CapturingMailer, createTestApp, type ErrorBody } from './test-app';

type Ctx = Awaited<ReturnType<typeof createTestApp>>;
type Project = {
  id: string;
  key: string;
  name: string;
  starred: boolean;
  archivedAt: string | null;
  owner: { id: string; name: string } | null;
  defaultEnvironment: string;
  stack: string[];
};

const vinapay = {
  key: 'vpw',
  name: 'VinaPay Wallet',
  description: 'Consumer e-wallet',
  defaultEnvironment: 'production',
  stack: ['React', 'Playwright'],
  color: '#3987e5',
};

describe('Projects (e2e)', () => {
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

  it('creates (key upper-cased, caller = owner), lists and reads', async () => {
    const linh = await signUp('Linh', 'linh@aurora.dev');
    const created = await http()
      .post(`/workspaces/${linh.workspaceId}/projects`)
      .set('Cookie', linh.cookie)
      .send(vinapay)
      .expect(201);
    const project = created.body.data as Project;
    expect(project).toMatchObject({
      key: 'VPW',
      name: 'VinaPay Wallet',
      defaultEnvironment: 'production',
      stack: ['React', 'Playwright'],
      starred: false,
      archivedAt: null,
      owner: { id: linh.userId, name: 'Linh' },
    });

    const list = await http()
      .get(`/workspaces/${linh.workspaceId}/projects`)
      .set('Cookie', linh.cookie)
      .expect(200);
    expect((list.body.data as Project[]).map((p) => p.key)).toEqual(['VPW']);
    await http()
      .get(`/projects/${project.id}`)
      .set('Cookie', linh.cookie)
      .expect(200);
  });

  it('rejects duplicate keys and invalid input', async () => {
    const linh = await signUp('Linh', 'linh@aurora.dev');
    const url = `/workspaces/${linh.workspaceId}/projects`;
    await http().post(url).set('Cookie', linh.cookie).send(vinapay).expect(201);
    const dup = await http()
      .post(url)
      .set('Cookie', linh.cookie)
      .send({ ...vinapay, key: 'VPW', name: 'Other' })
      .expect(409);
    expect((dup.body as ErrorBody).error.code).toBe('PROJECT_KEY_TAKEN');
    await http()
      .post(url)
      .set('Cookie', linh.cookie)
      .send({ ...vinapay, key: '1X' })
      .expect(400);
    await http()
      .post(url)
      .set('Cookie', linh.cookie)
      .send({ ...vinapay, key: 'ABC', defaultEnvironment: 'prod' })
      .expect(400);
  });

  it('searches, archives (hidden from the active list) and restores', async () => {
    const linh = await signUp('Linh', 'linh@aurora.dev');
    const url = `/workspaces/${linh.workspaceId}/projects`;
    const a = await http()
      .post(url)
      .set('Cookie', linh.cookie)
      .send(vinapay)
      .expect(201);
    await http()
      .post(url)
      .set('Cookie', linh.cookie)
      .send({ key: 'SNC', name: 'ShopNow Checkout' })
      .expect(201);

    const search = await http()
      .get(`${url}?q=shop`)
      .set('Cookie', linh.cookie)
      .expect(200);
    expect((search.body.data as Project[]).map((p) => p.key)).toEqual(['SNC']);

    const id = (a.body.data as Project).id;
    await http()
      .post(`/projects/${id}/archive`)
      .set('Cookie', linh.cookie)
      .expect(200);
    const active = await http().get(url).set('Cookie', linh.cookie).expect(200);
    expect((active.body.data as Project[]).map((p) => p.key)).toEqual(['SNC']);
    const archived = await http()
      .get(`${url}?archived=true`)
      .set('Cookie', linh.cookie)
      .expect(200);
    expect((archived.body.data as Project[]).map((p) => p.key)).toEqual([
      'VPW',
    ]);

    const restored = await http()
      .post(`/projects/${id}/restore`)
      .set('Cookie', linh.cookie)
      .expect(200);
    expect((restored.body.data as Project).archivedAt).toBeNull();
  });

  it('stars are personal and starred projects come first', async () => {
    const linh = await signUp('Linh', 'linh@aurora.dev');
    const bao = await addMember(linh, 'Bao', 'bao@aurora.dev', 'viewer');
    const url = `/workspaces/${linh.workspaceId}/projects`;
    await http()
      .post(url)
      .set('Cookie', linh.cookie)
      .send({ key: 'AAA', name: 'Alpha' })
      .expect(201);
    const z = await http()
      .post(url)
      .set('Cookie', linh.cookie)
      .send({ key: 'ZZZ', name: 'Zulu' })
      .expect(201);
    const zid = (z.body.data as Project).id;

    await http()
      .put(`/projects/${zid}/star`)
      .set('Cookie', bao.cookie)
      .expect(200);
    await http()
      .put(`/projects/${zid}/star`)
      .set('Cookie', bao.cookie)
      .expect(200); // idempotent

    const forBao = await http().get(url).set('Cookie', bao.cookie).expect(200);
    expect(
      (forBao.body.data as Project[]).map((p) => [p.key, p.starred]),
    ).toEqual([
      ['ZZZ', true],
      ['AAA', false],
    ]);
    const forLinh = await http()
      .get(url)
      .set('Cookie', linh.cookie)
      .expect(200);
    expect(
      (forLinh.body.data as Project[]).map((p) => [p.key, p.starred]),
    ).toEqual([
      ['AAA', false],
      ['ZZZ', false],
    ]);

    await http()
      .delete(`/projects/${zid}/star`)
      .set('Cookie', bao.cookie)
      .expect(200);
  });

  it('enforces roles and hides projects from non-members', async () => {
    const linh = await signUp('Linh', 'linh@aurora.dev');
    const viewer = await addMember(linh, 'David', 'david@aurora.dev', 'viewer');
    const member = await addMember(linh, 'Ha', 'ha@aurora.dev', 'member');
    const admin = await addMember(linh, 'Minh', 'minh@aurora.dev', 'admin');
    const outsider = await signUp('Eve', 'eve@other.dev');
    const url = `/workspaces/${linh.workspaceId}/projects`;

    for (const actor of [viewer, member]) {
      const denied = await http()
        .post(url)
        .set('Cookie', actor.cookie)
        .send(vinapay)
        .expect(403);
      expect((denied.body as ErrorBody).error.code).toBe('INSUFFICIENT_ROLE');
    }

    const created = await http()
      .post(url)
      .set('Cookie', admin.cookie)
      .send(vinapay)
      .expect(201);
    const id = (created.body.data as Project).id;
    expect((created.body.data as Project).owner?.name).toBe('Minh');

    await http()
      .patch(`/projects/${id}`)
      .set('Cookie', viewer.cookie)
      .send({ name: 'X' })
      .expect(403);
    await http()
      .patch(`/projects/${id}`)
      .set('Cookie', member.cookie)
      .send({ name: 'X' })
      .expect(403);
    await http()
      .post(`/projects/${id}/archive`)
      .set('Cookie', member.cookie)
      .expect(403);
    await http()
      .post(`/projects/${id}/restore`)
      .set('Cookie', member.cookie)
      .expect(403);
    await http()
      .patch(`/projects/${id}`)
      .set('Cookie', admin.cookie)
      .send({ name: 'VinaPay 2' })
      .expect(200);
    await http()
      .post(`/projects/${id}/archive`)
      .set('Cookie', admin.cookie)
      .expect(200);
    await http()
      .post(`/projects/${id}/restore`)
      .set('Cookie', admin.cookie)
      .expect(200);
    await http()
      .delete(`/projects/${id}`)
      .set('Cookie', member.cookie)
      .expect(403);

    const hidden = await http()
      .get(`/projects/${id}`)
      .set('Cookie', outsider.cookie)
      .expect(404);
    expect((hidden.body as ErrorBody).error.code).toBe('PROJECT_NOT_FOUND');
    await http().get(url).set('Cookie', outsider.cookie).expect(404);

    // owner must be a member of the workspace
    const badOwner = await http()
      .patch(`/projects/${id}`)
      .set('Cookie', admin.cookie)
      .send({ ownerId: outsider.userId })
      .expect(400);
    expect((badOwner.body as ErrorBody).error.code).toBe('OWNER_NOT_MEMBER');

    await http()
      .delete(`/projects/${id}`)
      .set('Cookie', linh.cookie)
      .expect(204);
    await http().get(`/projects/${id}`).set('Cookie', linh.cookie).expect(404);
  });
});
