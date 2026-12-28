import { createTestApp } from './test-app';

type Case = { id: string; title: string };

/** What the test tree of the Test Cases page asks for: matches per suite, a suite's own cases, a run per tag. */
describe('Test tree: counts per suite, own cases, runs by tag (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.app.close());
  beforeEach(() => t.reset());

  /** Client (folder) > Login (1 case) > SSO (2 cases); Fees (1); one case without a suite. */
  async function setup() {
    const owner = await t.signUp('Owner', 'owner@veriqa.test');
    const send = (method: 'post' | 'get', path: string, body?: object) =>
      t.http()[method](path).set('Cookie', owner.cookie).send(body);
    const project = await send(
      'post',
      `/workspaces/${owner.workspaceId}/projects`,
      { key: 'VPW', name: 'Shop' },
    ).expect(201);
    const at = `/projects/${project.body.data.id as string}`;
    const suite = async (name: string, parentId?: string, kind = 'suite') =>
      (await send('post', `${at}/suites`, { name, parentId, kind }).expect(201))
        .body.data.id as string;
    const add = async (
      title: string,
      suiteId: string | null,
      tags: string[] = [],
      more: object = {},
    ) =>
      (
        await send('post', `${at}/test-cases`, {
          title,
          suiteId,
          tags,
          steps: [{ action: 'a', expected: 'b' }],
          ...more,
        }).expect(201)
      ).body.data.id as string;
    const client = await suite('Client', undefined, 'folder');
    const login = await suite('Login', client);
    const sso = await suite('SSO', login);
    const fees = await suite('Fees');
    const ids = {
      signIn: await add('Signs in', login, ['smoke']),
      google: await add('Google', sso, ['wyden', 'smoke']),
      microsoft: await add('Microsoft', sso, ['wyden']),
      fee: await add('Pays a fee', fees, []),
      loose: await add('Loose one', null, ['wyden']),
    };
    const get = async <T>(path: string, status = 200) =>
      (await send('get', at + path).expect(status)).body.data as T;
    return { owner, send, at, get, add, ids, client, login, sso, fees };
  }

  it('counts the matching cases in each suite itself', async () => {
    const { get, login, sso, fees, client, send, at, ids } = await setup();
    const counts = async (query: string) => {
      const r = await get<{
        total: number;
        noSuite: number;
        suites: { id: string; count: number }[];
      }>(`/test-cases/per-suite${query}`);
      return {
        total: r.total,
        noSuite: r.noSuite,
        ...Object.fromEntries(r.suites.map((s) => [s.id, s.count])),
      };
    };
    expect(await counts('')).toEqual({
      total: 5,
      noSuite: 1,
      [login]: 1,
      [sso]: 2,
      [fees]: 1,
    });
    expect(await counts('?tags=wyden')).toEqual({
      total: 3,
      noSuite: 1,
      [sso]: 2,
    });
    expect(await counts('?tags=wyden&q=goo')).toEqual({
      total: 1,
      noSuite: 0,
      [sso]: 1,
    });
    expect(await counts(`?suiteId=${client}`)).toEqual({
      total: 3,
      noSuite: 0,
      [login]: 1,
      [sso]: 2,
    });
    expect(await counts('?q=nothing-like-this')).toEqual({
      total: 0,
      noSuite: 0,
    });
    // a deleted case is not counted
    await send('post', `${at}/test-cases/bulk-delete`, {
      ids: [ids.google],
    }).expect(200);
    expect(await counts('?tags=wyden')).toEqual({
      total: 2,
      noSuite: 1,
      [sso]: 1,
    });
  });

  it('lists the cases of a suite itself with direct=true', async () => {
    const { get, login, client } = await setup();
    const titles = async (query: string) =>
      (await get<Case[]>(`/test-cases?${query}&sort=title`)).map(
        (c) => c.title,
      );
    expect(await titles(`suiteId=${login}`)).toEqual([
      'Google',
      'Microsoft',
      'Signs in',
    ]);
    expect(await titles(`suiteId=${login}&direct=true`)).toEqual(['Signs in']);
    expect(await titles(`suiteId=${login}&direct=false`)).toHaveLength(3);
    expect(await titles(`suiteId=${client}&direct=true`)).toEqual([]);
    await get(`/test-cases?suiteId=${login}&direct=maybe`, 400);
    // a suite of nobody is still not found
    await get(
      '/test-cases?suiteId=01a2bb99-62ab-7843-961d-85712b37b0fc&direct=true',
      404,
    );
  });

  it('starts a manual run of a tag', async () => {
    const { send, at, get, add, fees } = await setup();
    await add('Old one', fees, ['wyden'], { status: 'deprecated' });
    const run = (body: object, status = 201) =>
      send('post', `${at}/runs`, {
        name: 'Tagged',
        environment: 'staging',
        ...body,
      }).expect(status);
    const made = await run({ tags: ['WYDEN'] });
    expect(made.body.data.total).toBe(3);
    const results = await get<Case[]>(
      `/runs/${made.body.data.id as string}/results`,
    );
    expect(results.map((r) => r.title).sort()).toEqual([
      'Google',
      'Loose one',
      'Microsoft',
    ]);
    // with a suite: both, each case once
    expect(
      (await run({ tags: ['wyden', 'smoke'], suiteIds: [fees] })).body.data
        .total,
    ).toBe(5);
    expect((await run({ tags: ['nothing'] }, 400)).body.error.code).toBe(
      'RUN_HAS_NO_CASES',
    );
    expect((await run({ tags: [] }, 400)).body.error.code).toBe(
      'RUN_HAS_NO_CASES',
    );
  });

  it('keeps people outside the workspace out', async () => {
    const { at } = await setup();
    const other = await t.signUp('Other', 'other@veriqa.test');
    await t
      .http()
      .get(`${at}/test-cases/per-suite`)
      .set('Cookie', other.cookie)
      .expect(404);
  });
});
