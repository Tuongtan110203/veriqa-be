import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import { CapturingMailer, createTestApp, type ErrorBody } from './test-app';

type Ctx = Awaited<ReturnType<typeof createTestApp>>;
type User = { cookie: string; userId: string; workspaceId: string };
type Suite = {
  id: string;
  parentId: string | null;
  name: string;
  position: number;
  caseCount: number;
};
type Case = {
  id: string;
  code: string;
  number: number;
  title: string;
  priority: string;
  status: string;
  suite: { id: string; name: string } | null;
  owner: { id: string; name: string } | null;
  tags: string[];
  stepCount: number;
  steps?: { action: string; data: string | null; expected: string }[];
  automated: boolean;
};
type Revision = {
  version: number;
  changedFields: string[];
  changedBy: { id: string } | null;
};

describe('Test management — suites, test cases, tags, history (e2e)', () => {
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

  async function project(owner: User, key = 'VPW') {
    const res = await http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key, name: `Project ${key}` })
      .expect(201);
    return (res.body.data as { id: string }).id;
  }

  const as = (u: User) => ({
    get: (url: string) => http().get(url).set('Cookie', u.cookie),
    post: (url: string, body?: object) =>
      http().post(url).set('Cookie', u.cookie).send(body),
    patch: (url: string, body: object) =>
      http().patch(url).set('Cookie', u.cookie).send(body),
    del: (url: string) => http().delete(url).set('Cookie', u.cookie),
  });

  const sample = {
    title: 'Top up wallet with a linked card',
    module: 'Payments',
    priority: 'high',
    type: 'smoke',
    preconditions: 'Signed in',
    steps: [
      { action: 'Open top-up', expected: 'Form shows' },
      { action: 'Enter amount', data: '100000', expected: 'Balance +100,000' },
    ],
    tags: ['payments', '#Smoke', 'smoke'],
  };

  it('creates a case numbered <KEY><6 digits> with steps, de-duplicated tags and history v1', async () => {
    const linh = await signUp('Linh', 'linh@aurora.dev');
    const p = await project(linh);
    const a = as(linh);

    const c1 = (await a.post(`/projects/${p}/test-cases`, sample).expect(201))
      .body.data as Case;
    expect(c1).toMatchObject({
      code: `VPW${c1.number}`,
      priority: 'high',
      status: 'draft',
      owner: { id: linh.userId },
      tags: ['payments', 'Smoke'],
      stepCount: 2,
    });
    expect(c1.steps).toEqual([
      { action: 'Open top-up', data: null, expected: 'Form shows' },
      { action: 'Enter amount', data: '100000', expected: 'Balance +100,000' },
    ]);
    const c2 = (
      await a
        .post(`/projects/${p}/test-cases`, { title: 'Second case' })
        .expect(201)
    ).body.data as Case;
    for (const { number } of [c1, c2]) {
      expect(number).toBeGreaterThanOrEqual(100_000);
      expect(number).toBeLessThanOrEqual(999_999);
    }
    expect(c2.number).not.toBe(c1.number);

    const hist = (
      await a.get(`/projects/${p}/test-cases/${c1.id}/revisions`).expect(200)
    ).body.data as Revision[];
    expect(hist).toEqual([
      expect.objectContaining({
        version: 1,
        changedFields: ['created'],
        changedBy: expect.objectContaining({ id: linh.userId }),
      }),
    ]);

    const tags = (await a.get(`/projects/${p}/tags`).expect(200)).body.data as {
      name: string;
      caseCount: number;
    }[];
    expect(tags.map((t) => [t.name, t.caseCount])).toEqual([
      ['payments', 1],
      ['Smoke', 1],
    ]);
    const stats = (await a.get(`/projects/${p}/test-cases/stats`).expect(200))
      .body.data as {
      total: number;
      automated: number;
      byResult: Record<string, number>;
      byStatus: Record<string, number>;
    };
    expect(stats).toMatchObject({
      total: 2,
      automated: 0,
      byResult: { not_run: 2, failed: 0 },
      byStatus: { draft: 2, active: 0 },
    });
    // project cards get real counts
    const proj = (await a.get(`/projects/${p}`).expect(200)).body.data as {
      testCaseCount: number;
    };
    expect(proj.testCaseCount).toBe(2);
  });

  it('validates input (EP/BVA) with per-field details', async () => {
    const linh = await signUp('Linh', 'linh@aurora.dev');
    const p = await project(linh);
    const a = as(linh);
    const bad = async (body: object, field: string) => {
      const res = await a.post(`/projects/${p}/test-cases`, body).expect(400);
      const err = (res.body as ErrorBody).error;
      expect(err.code).toBe('VALIDATION_FAILED');
      expect(
        Object.keys(err.details ?? {}).some(
          (k) => k === field || k.startsWith(`${field}.`),
        ),
      ).toBe(true);
    };
    await bad({ title: 'ab' }, 'title'); // < 3
    await bad({ title: 'x'.repeat(301) }, 'title'); // > 300
    await bad({ title: 'Valid', priority: 'urgent' }, 'priority');
    await bad({ title: 'Valid', steps: [{ action: '' }] }, 'steps');
    await bad(
      { title: 'Valid', steps: Array(101).fill({ action: 'a' }) },
      'steps',
    );
    await bad(
      { title: 'Valid', tags: Array.from({ length: 21 }, (_, i) => `t${i}`) },
      'tags',
    );
    await bad({ title: 'Valid', unknown: 1 }, 'unknown');
    await a.post(`/projects/${p}/test-cases`, { title: 'abc' }).expect(201); // = 3
    await a
      .post(`/projects/${p}/test-cases`, { title: 'x'.repeat(300) })
      .expect(201); // = 300
  });

  it('enforces roles: viewer reads only, member writes; non-members get 404 (no IDOR)', async () => {
    const linh = await signUp('Linh', 'linh@aurora.dev');
    const p = await project(linh);
    const viewer = await addMember(linh, 'Vy', 'vy@aurora.dev', 'viewer');
    const member = await addMember(linh, 'Minh', 'minh@aurora.dev', 'member');
    const outsider = await signUp('Olga', 'olga@else.dev');
    const c = (
      await as(linh).post(`/projects/${p}/test-cases`, sample).expect(201)
    ).body.data as Case;

    await as(viewer).get(`/projects/${p}/test-cases`).expect(200);
    await as(viewer).get(`/projects/${p}/test-cases/${c.id}`).expect(200);
    const denied = await as(viewer)
      .post(`/projects/${p}/test-cases`, { title: 'Nope nope' })
      .expect(403);
    expect((denied.body as ErrorBody).error.code).toBe('INSUFFICIENT_ROLE');
    await as(viewer)
      .patch(`/projects/${p}/test-cases/${c.id}`, { title: 'Hacked' })
      .expect(403);
    await as(viewer).post(`/projects/${p}/suites`, { name: 'S' }).expect(403);

    await as(member)
      .patch(`/projects/${p}/test-cases/${c.id}`, { status: 'active' })
      .expect(200);
    await as(member).post(`/projects/${p}/suites`, { name: 'S' }).expect(201);

    for (const res of [
      await as(outsider).get(`/projects/${p}/test-cases`),
      await as(outsider).get(`/projects/${p}/test-cases/${c.id}`),
      await as(outsider).get(`/projects/${p}/suites`),
    ]) {
      expect(res.status).toBe(404);
      expect((res.body as ErrorBody).error.code).toBe('PROJECT_NOT_FOUND');
    }
    await http().get(`/projects/${p}/test-cases`).expect(401);

    // a case id from another project is not reachable through this project
    const p2 = await project(linh, 'SNC');
    const res = await as(linh)
      .get(`/projects/${p2}/test-cases/${c.id}`)
      .expect(404);
    expect((res.body as ErrorBody).error.code).toBe('TEST_CASE_NOT_FOUND');
    await as(linh).get(`/projects/${p}/test-cases/not-a-uuid`).expect(404);
  });

  it('builds a suite tree, filters by suite incl. sub-suites, blocks cycles, bins its cases on delete', async () => {
    const linh = await signUp('Linh', 'linh@aurora.dev');
    const p = await project(linh);
    const a = as(linh);
    const root = (
      await a.post(`/projects/${p}/suites`, { name: 'Payments' }).expect(201)
    ).body.data as Suite;
    const child = (
      await a
        .post(`/projects/${p}/suites`, { name: 'Refunds', parentId: root.id })
        .expect(201)
    ).body.data as Suite;
    const other = (
      await a.post(`/projects/${p}/suites`, { name: 'Auth' }).expect(201)
    ).body.data as Suite;
    expect([root.position, other.position, child.position]).toEqual([0, 1, 0]);

    await a
      .post(`/projects/${p}/test-cases`, { title: 'In root', suiteId: root.id })
      .expect(201);
    const inChild = (
      await a
        .post(`/projects/${p}/test-cases`, {
          title: 'In child',
          suiteId: child.id,
        })
        .expect(201)
    ).body.data as Case;
    await a
      .post(`/projects/${p}/test-cases`, { title: 'No suite' })
      .expect(201);

    const inRoot = (
      await a.get(`/projects/${p}/test-cases?suiteId=${root.id}`).expect(200)
    ).body;
    expect((inRoot.data as Case[]).map((x) => x.title).sort()).toEqual([
      'In child',
      'In root',
    ]);
    const none = (
      await a.get(`/projects/${p}/test-cases?suiteId=none`).expect(200)
    ).body.data as Case[];
    expect(none.map((x) => x.title)).toEqual(['No suite']);

    const cycle = await a
      .patch(`/projects/${p}/suites/${root.id}`, { parentId: child.id })
      .expect(400);
    expect((cycle.body as ErrorBody).error.code).toBe('SUITE_CYCLE');
    await a
      .patch(`/projects/${p}/suites/${root.id}`, { parentId: root.id })
      .expect(400);

    const moved = (
      await a
        .patch(`/projects/${p}/suites/${child.id}`, { parentId: other.id })
        .expect(200)
    ).body.data as Suite;
    expect(moved.parentId).toBe(other.id);

    // a suite of another project can't be used as parent or as case suite
    const p2 = await project(linh, 'SNC');
    const foreign = (
      await a.post(`/projects/${p2}/suites`, { name: 'Foreign' }).expect(201)
    ).body.data as Suite;
    const e1 = await a
      .post(`/projects/${p}/suites`, { name: 'X', parentId: foreign.id })
      .expect(404);
    expect((e1.body as ErrorBody).error.code).toBe('SUITE_NOT_FOUND');
    await a
      .post(`/projects/${p}/test-cases`, {
        title: 'Bad suite',
        suiteId: foreign.id,
      })
      .expect(404);

    await a.del(`/projects/${p}/suites/${other.id}`).expect(204); // takes "Refunds" with it
    const suites = (await a.get(`/projects/${p}/suites`).expect(200)).body
      .data as Suite[];
    expect(suites.map((s) => s.name)).toEqual(['Payments']);
    const titles = async () =>
      (
        (await a.get(`/projects/${p}/test-cases`).expect(200)).body
          .data as Case[]
      )
        .map((x) => x.title)
        .sort();
    expect(await titles()).toEqual(['In root', 'No suite']);
    // the case that was in "Refunds" is in the bin, not lost
    await a.post(`/projects/${p}/test-cases/${inChild.id}/restore`).expect(200);
    expect(await titles()).toEqual(['In child', 'In root', 'No suite']);
  });

  it('searches, filters, sorts and paginates on the server', async () => {
    const linh = await signUp('Linh', 'linh@aurora.dev');
    const p = await project(linh);
    const a = as(linh);
    const made: Case[] = [];
    const make = async (title: string, extra: object = {}) => {
      const res = await a
        .post(`/projects/${p}/test-cases`, { title, ...extra })
        .expect(201);
      made.push(res.body.data as Case);
    };
    await make('Login with password', {
      priority: 'critical',
      status: 'active',
      tags: ['auth'],
    });
    await make('Login with OTP', {
      priority: 'low',
      tags: ['auth', 'otp'],
      automated: true,
    });
    await make('Pay a bill 100%_off', { priority: 'high', type: 'api' });
    for (let i = 0; i < 5; i++) await make(`Filler case ${i}`);
    /** Codes in the default order of the list, by number. */
    const codes = (cases: Case[]) =>
      [...cases].sort((x, y) => x.number - y.number).map((c) => c.code);
    const [password, otp, bill] = made;

    const q = async (qs: string) =>
      (await a.get(`/projects/${p}/test-cases?${qs}`).expect(200)).body as {
        data: Case[];
        meta: { page: number; pageSize: number; total: number };
      };
    expect((await q('q=login')).data.map((c) => c.code)).toEqual(
      codes([password, otp]),
    );
    expect(
      (await q(`q=${bill.code.toLowerCase()}`)).data.map((c) => c.title),
    ).toEqual(['Pay a bill 100%_off']);
    expect((await q('q=100%25_')).meta.total).toBe(1); // % and _ are literal
    expect((await q('priority=critical,high')).meta.total).toBe(2);
    expect((await q('tags=otp')).data.map((c) => c.code)).toEqual([otp.code]);
    expect((await q('tags=AUTH')).meta.total).toBe(2); // case-insensitive
    expect((await q('automated=true')).meta.total).toBe(1);
    expect((await q('status=active&type=functional')).meta.total).toBe(1);
    expect((await q('sort=priority&order=asc')).data[0].priority).toBe(
      'critical',
    );
    expect((await q('sort=number&order=desc')).data[0].code).toBe(
      codes(made)[7],
    );

    const page2 = await q('pageSize=3&page=2');
    expect(page2.meta).toEqual({ page: 2, pageSize: 3, total: 8 });
    expect(page2.data.map((c) => c.code)).toEqual(codes(made).slice(3, 6));
    expect((await q('pageSize=3&page=9')).data).toEqual([]);

    for (const bad of [
      'pageSize=0',
      'pageSize=201',
      'page=0',
      'sort=owner',
      'priority=urgent',
      'suiteId=abc',
    ]) {
      const res = await a.get(`/projects/${p}/test-cases?${bad}`).expect(400);
      expect((res.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
    }
  });

  it('updates with history of changed fields; no-op saves add no version', async () => {
    const linh = await signUp('Linh', 'linh@aurora.dev');
    const minh = await addMember(linh, 'Minh', 'minh@aurora.dev', 'member');
    const p = await project(linh);
    const c = (
      await as(linh).post(`/projects/${p}/test-cases`, sample).expect(201)
    ).body.data as Case;
    const url = `/projects/${p}/test-cases/${c.id}`;

    const upd = (
      await as(minh)
        .patch(url, {
          title: 'Top up via card',
          steps: [{ action: 'Only step' }],
          tags: ['new'],
        })
        .expect(200)
    ).body.data as Case;
    expect(upd).toMatchObject({
      title: 'Top up via card',
      stepCount: 1,
      tags: ['new'],
    });
    await as(minh).patch(url, { title: 'Top up via card' }).expect(200); // no change
    await as(linh).patch(url, { ownerId: minh.userId }).expect(200);

    const hist = (await as(linh).get(`${url}/revisions`).expect(200)).body
      .data as Revision[];
    expect(hist.map((h) => [h.version, h.changedFields])).toEqual([
      [3, ['ownerId']],
      [2, ['title', 'steps', 'tags']],
      [1, ['created']],
    ]);
    expect(hist[1].changedBy?.id).toBe(minh.userId);

    const outsider = await signUp('Olga', 'olga@else.dev');
    const res = await as(linh)
      .patch(url, { ownerId: outsider.userId })
      .expect(400);
    expect((res.body as ErrorBody).error.code).toBe('OWNER_NOT_MEMBER');
  });

  it('bulk-updates and bulk-deletes only cases of this project; delete is soft and restorable', async () => {
    const linh = await signUp('Linh', 'linh@aurora.dev');
    const p = await project(linh);
    const p2 = await project(linh, 'SNC');
    const a = as(linh);
    const ids: string[] = [];
    for (const t of ['One case', 'Two case', 'Three case'])
      ids.push(
        (
          (
            await a
              .post(`/projects/${p}/test-cases`, { title: t, tags: ['old'] })
              .expect(201)
          ).body.data as Case
        ).id,
      );
    const foreign = (
      (
        await a
          .post(`/projects/${p2}/test-cases`, { title: 'Foreign one' })
          .expect(201)
      ).body.data as Case
    ).id;
    const suite = (
      (await a.post(`/projects/${p}/suites`, { name: 'Smoke' }).expect(201))
        .body.data as Suite
    ).id;

    const bulk = await a
      .post(`/projects/${p}/test-cases/bulk`, {
        ids: [ids[0], ids[1], foreign],
        patch: {
          status: 'active',
          suiteId: suite,
          addTags: ['reg'],
          removeTags: ['old'],
        },
      })
      .expect(200);
    expect(bulk.body.data).toEqual({ updated: 2 });
    const one = (await a.get(`/projects/${p}/test-cases/${ids[0]}`).expect(200))
      .body.data as Case;
    expect(one).toMatchObject({
      status: 'active',
      suite: { id: suite },
      tags: ['reg'],
    });
    const untouched = (
      await a.get(`/projects/${p2}/test-cases/${foreign}`).expect(200)
    ).body.data as Case;
    expect(untouched.status).toBe('draft');

    await a
      .post(`/projects/${p}/test-cases/bulk`, { ids: [], patch: {} })
      .expect(400);

    const del = await a
      .post(`/projects/${p}/test-cases/bulk-delete`, { ids: [ids[0], foreign] })
      .expect(200);
    expect(del.body.data).toEqual({ deleted: 1 });
    await a.get(`/projects/${p}/test-cases/${ids[0]}`).expect(404);
    expect(
      (await a.get(`/projects/${p}/test-cases`).expect(200)).body.meta.total,
    ).toBe(2);

    await a.post(`/projects/${p}/test-cases/${ids[0]}/restore`).expect(200);
    expect(
      (await a.get(`/projects/${p}/test-cases`).expect(200)).body.meta.total,
    ).toBe(3);
    const hist = (
      await a.get(`/projects/${p}/test-cases/${ids[0]}/revisions`).expect(200)
    ).body.data as Revision[];
    expect(hist.map((h) => h.changedFields[0])).toEqual([
      'restored',
      'deleted',
      'suiteId',
      'created',
    ]);

    await a.del(`/projects/${p}/test-cases/${ids[2]}`).expect(204);
    await a.del(`/projects/${p}/test-cases/${ids[2]}`).expect(404); // already deleted
  });

  it('imports rows atomically: all created, or none when one row is invalid', async () => {
    const linh = await signUp('Linh', 'linh@aurora.dev');
    const p = await project(linh);
    const a = as(linh);
    const suite = (
      (await a.post(`/projects/${p}/suites`, { name: 'Imported' }).expect(201))
        .body.data as Suite
    ).id;

    const ok = await a
      .post(`/projects/${p}/test-cases/import`, {
        suiteId: suite,
        cases: [
          {
            title: 'Imported one',
            steps: [{ action: 'Do', expected: 'Done' }],
            tags: ['csv'],
          },
          { title: 'Imported two', suiteId: null },
        ],
      })
      .expect(201);
    expect(ok.body.data.created).toBe(2);
    const inSuite = (
      await a.get(`/projects/${p}/test-cases?suiteId=${suite}`).expect(200)
    ).body.data as Case[];
    expect(inSuite.map((c) => c.title)).toEqual(['Imported one']);

    const outsider = await signUp('Olga', 'olga@else.dev');
    await a
      .post(`/projects/${p}/test-cases/import`, {
        cases: [
          { title: 'Would be three' },
          { title: 'Bad owner', ownerId: outsider.userId },
        ],
      })
      .expect(400);
    expect(
      (await a.get(`/projects/${p}/test-cases`).expect(200)).body.meta.total,
    ).toBe(2);

    await a.post(`/projects/${p}/test-cases/import`, { cases: [] }).expect(400);
  });
});
