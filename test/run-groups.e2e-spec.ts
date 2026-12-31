import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import {
  groupOfRun,
  planGroups,
  type RunTests,
} from '../src/modules/executions/run-grouping';
import { createTestApp, ErrorBody } from './test-app';

const suite = (id: string, parentId: string | null = null, name = id) => ({
  id,
  parentId,
  name,
});
const group = (
  id: string,
  suiteId: string | null,
  parentId: string | null = null,
  name = id,
) => ({ id, suiteId, parentId, name });

describe('Which group a CI run belongs to', () => {
  const suites = [
    suite('e2e'),
    suite('client', 'e2e'),
    suite('auth', 'client'),
    suite('login', 'auth'),
    suite('forgot', 'auth'),
    suite('wallet', 'client'),
    suite('admin', 'e2e'),
    suite('admin-auth', 'admin', 'auth'),
  ];
  const groups = [
    group('g-client', 'client'),
    group('g-auth', 'auth', 'g-client'),
    group('g-admin', 'admin'),
    group('g-admin-auth', 'admin-auth', 'g-admin', 'auth'),
  ];
  const ran = (...of: [string | null, number, string?][]): RunTests[] =>
    of.map(([suiteId, n, suiteName]) => ({
      suiteId,
      n,
      suiteName: suiteName ?? null,
    }));

  it.each([
    ['one suite → the folder above it', ran(['login', 5]), 'g-auth'],
    ['two suites of a folder', ran(['login', 9], ['forgot', 1]), 'g-auth'],
    [
      'two folders → what they share',
      ran(['login', 9], ['wallet', 1]),
      'g-client',
    ],
    ['same name elsewhere', ran(['admin-auth', 2]), 'g-admin-auth'],
    [
      'nothing shared that has a group',
      ran(['login', 9], ['admin-auth', 1]),
      null,
    ],
    [
      'some tests without a case (20 %)',
      ran(['login', 8], [null, 2]),
      'g-auth',
    ],
    ['too many without a case', ran(['login', 7], [null, 3]), null],
    ['no tests', [], null],
  ])('%s', (_, tests, expected) => {
    expect(groupOfRun(groups, suites, tests)).toBe(expected);
  });

  it('still finds groups made by hand by their name', () => {
    const byHand = [
      group('a', null, null, 'Authentication'),
      group('b', null, 'a', 'Login'),
    ];
    const path = (name: string, n: number) => ran([null, n, name]);
    expect(groupOfRun(byHand, [], path('Authentication / Login', 3))).toBe('b');
    expect(
      groupOfRun(
        byHand,
        [],
        path('Authentication / Authentication - Login', 3),
      ),
    ).toBe('b');
    expect(
      groupOfRun(
        byHand,
        [],
        [...path('Authentication / X', 1), ...path('Authentication / Y', 1)],
      ),
    ).toBe('a');
    expect(groupOfRun(byHand, [], path('Payments', 3))).toBeNull();
  });
});

describe('Which groups the suites ask for', () => {
  const suites = [
    suite('root'),
    suite('client', 'root'),
    suite('auth', 'client'),
    suite('login', 'auth'),
    suite('admin', 'root'),
  ];
  it('skips folders that are not chosen', () => {
    const plan = planGroups(suites, new Set(['client', 'login', 'admin']), []);
    expect(
      plan.create.map((c) => [c.suiteId, c.parent?.suiteId ?? null]),
    ).toEqual([
      ['client', null],
      ['login', 'client'],
      ['admin', null],
    ]);
  });
  it('puts new ones into groups that are there, chosen again or not', () => {
    const there = [group('g', 'client')];
    const plan = planGroups(suites, new Set(['auth']), there);
    expect(plan.create).toEqual([
      {
        suiteId: 'auth',
        name: 'auth',
        parent: { existing: 'g', suiteId: 'client' },
      },
    ]);
    expect(plan.existing).toBe(0);
  });
  it('takes over a group made by hand with that name in that place, once', () => {
    const there = [
      group('h', null, null, 'Client '),
      group('elsewhere', null, 'h', 'admin'),
    ];
    const plan = planGroups(suites, new Set(['client', 'admin']), there);
    expect(plan.adopt).toEqual([{ groupId: 'h', suiteId: 'client' }]);
    expect(plan.create.map((c) => c.suiteId)).toEqual(['admin']);
  });
});

describe('Run groups from suites (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let app: INestApplication<App>;
  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  beforeEach(() => ctx.reset());
  afterAll(() => app.close());

  async function setup(email = 'owner@veriqa.test') {
    const owner = await ctx.signUp('Owner', email, 'Acme');
    const send = (
      method: 'get' | 'post' | 'patch' | 'delete',
      url: string,
      body?: object,
      cookie = owner.cookie,
    ) => ctx.http()[method](url).set('Cookie', cookie).send(body);
    const made = async (url: string, body: object) =>
      (await send('post', url, body).expect(201)).body.data as {
        id: string;
        code: string;
        token: string;
      };
    const project = await made(`/workspaces/${owner.workspaceId}/projects`, {
      key: 'PAY',
      name: 'Pay',
    });
    const at = `/projects/${project.id}`;
    const folder = async (name: string, parentId?: string) =>
      (await made(`${at}/suites`, { name, parentId, kind: 'folder' })).id;
    const root = await folder('automation');
    const client = await folder('client', root);
    const auth = await folder('auth', client);
    const admin = await folder('admin', root);
    const caseIn = async (suiteId: string) =>
      made(`${at}/test-cases`, { title: `Test in ${suiteId}`, suiteId });
    const { token } = await made(
      `/workspaces/${owner.workspaceId}/api-tokens`,
      { name: 'CI', scopes: ['results:write'] },
    );
    const ci = (method: 'post' | 'patch', path: string, body: object) =>
      ctx
        .http()
        [method](`/ingest${at}/runs${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body);
    const ciRun = async (
      tests: { title: string; caseCode?: string; filePath?: string }[],
      finish = true,
    ) => {
      const id = (await ci('post', '', { name: 'CI' }).expect(201)).body.data
        .id as string;
      await ci('post', `/${id}/results`, {
        results: tests.map((t) => ({ status: 'passed', ...t })),
      }).expect(201);
      if (finish)
        await ci('patch', `/${id}/finish`, { status: 'passed' }).expect(200);
      return id;
    };
    const groups = async () =>
      (await send('get', `${at}/run-groups`).expect(200)).body.data as {
        id: string;
        name: string;
        parentId: string | null;
        kind: string;
        suiteId: string | null;
        runCount: number;
      }[];
    const groupOf = async (runId: string) => {
      const run = (await send('get', `${at}/runs/${runId}`).expect(200)).body
        .data as { runGroupId: string | null };
      return (
        (await groups()).find((g) => g.id === run.runGroupId)?.name ?? null
      );
    };
    const from = (body: object, cookie?: string) =>
      send('post', `${at}/run-groups/from-suites`, body, cookie);
    return {
      owner,
      at,
      send,
      made,
      root,
      client,
      auth,
      admin,
      caseIn,
      ciRun,
      groups,
      groupOf,
      from,
    };
  }

  it('makes the tree, sorts earlier and later runs, and can be repeated', async () => {
    const s = await setup();
    const [login, orders] = [await s.caseIn(s.auth), await s.caseIn(s.admin)];
    const setupStep = { title: 'sign in', filePath: 'tests/auth.setup.ts' };
    // more setup steps than tests: they do not count
    const earlier = await s.ciRun([
      { title: 'works', caseCode: login.code },
      setupStep,
      { ...setupStep, title: 'sign in 2' },
    ]);
    const both = await s.ciRun([
      { title: 'works', caseCode: login.code },
      { title: 'works', caseCode: orders.code },
    ]);
    const open = await s.ciRun(
      [{ title: 'works', caseCode: orders.code }],
      false,
    );
    expect(await s.groupOf(earlier)).toBeNull();

    const body = {
      kind: 'automated',
      suiteIds: [s.auth, s.client, s.admin],
      sortRuns: true,
    };
    expect((await s.from(body).expect(200)).body.data).toEqual({
      created: 3,
      existing: 0,
      sortedRuns: 1,
    });
    const groups = await s.groups();
    const named = (name: string) => groups.find((g) => g.name === name)!;
    expect(named('auth')).toMatchObject({
      parentId: named('client').id,
      suiteId: s.auth,
      kind: 'automated',
    });
    expect(named('client').parentId).toBeNull();
    expect(await s.groupOf(earlier)).toBe('auth');
    expect(await s.groupOf(both)).toBeNull();
    expect(await s.groupOf(open)).toBeNull();

    // a renamed group keeps its runs coming
    await s
      .send('patch', `${s.at}/run-groups/${named('auth').id}`, {
        name: 'Sign-in',
      })
      .expect(200);
    expect(
      await s.groupOf(
        await s.ciRun([{ title: 'works', caseCode: login.code }]),
      ),
    ).toBe('Sign-in');

    expect((await s.from(body).expect(200)).body.data).toEqual({
      created: 0,
      existing: 3,
      sortedRuns: 0,
    });
    expect(await s.groups()).toHaveLength(3);

    // a run somebody placed is not moved
    await s
      .send('patch', `${s.at}/runs/${earlier}`, {
        runGroupId: named('admin').id,
      })
      .expect(200);
    await s.from(body).expect(200);
    expect(await s.groupOf(earlier)).toBe('admin');
  });

  it('keeps manual and CI groups apart', async () => {
    const s = await setup();
    const c = await s.caseIn(s.auth);
    await s
      .from({ kind: 'manual', suiteIds: [s.auth], sortRuns: true })
      .expect(200);
    await s
      .from({ kind: 'automated', suiteIds: [s.auth, s.client] })
      .expect(200);
    const groups = await s.groups();
    expect(groups).toHaveLength(3);
    const manual = groups.find((g) => g.kind === 'manual')!;
    const automated = groups.find((g) => g.kind === 'automated')!;
    const run = { name: 'Manual', environment: 'staging', caseIds: [c.id] };
    const refused = await s
      .send('post', `${s.at}/runs`, { ...run, runGroupId: automated.id })
      .expect(400);
    expect((refused.body as ErrorBody).error.code).toBe('RUN_GROUP_KIND');
    const { id } = await s.made(`${s.at}/runs`, {
      ...run,
      runGroupId: manual.id,
    });
    await s
      .send('patch', `${s.at}/runs/${id}`, { runGroupId: automated.id })
      .expect(400);
    await s
      .send('patch', `${s.at}/run-groups/${manual.id}`, {
        parentId: automated.id,
      })
      .expect(400);
  });

  it('survives its suite, and two clicks at once', async () => {
    const s = await setup();
    const body = { kind: 'automated', suiteIds: [s.client, s.auth] };
    const both = await Promise.all([s.from(body), s.from(body)]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(await s.groups()).toHaveLength(2);
    await s.send('delete', `${s.at}/suites/${s.client}`).expect(204);
    expect((await s.groups()).map((g) => g.suiteId)).toEqual([null, null]);
  });

  it('refuses what it cannot use', async () => {
    const s = await setup();
    const other = await setup('other@veriqa.test');
    const code = async (body: object, status: number, cookie?: string) =>
      ((await s.from(body, cookie).expect(status)).body as ErrorBody).error
        .code;
    const ok = { kind: 'automated', suiteIds: [s.auth] };
    expect(await code({ ...ok, suiteIds: [] }, 400)).toBe('VALIDATION_FAILED');
    expect(await code({ ...ok, suiteIds: ['x'] }, 400)).toBe(
      'VALIDATION_FAILED',
    );
    expect(await code({ ...ok, suiteIds: [s.auth, s.auth] }, 400)).toBe(
      'VALIDATION_FAILED',
    );
    expect(await code({ suiteIds: [s.auth] }, 400)).toBe('VALIDATION_FAILED');
    expect(await code({ ...ok, more: 1 }, 400)).toBe('VALIDATION_FAILED');
    expect(await code({ ...ok, suiteIds: [s.auth, other.auth] }, 404)).toBe(
      'SUITE_NOT_FOUND',
    );
    expect(await code(ok, 404, other.owner.cookie)).toBe('PROJECT_NOT_FOUND');
    expect(await code(ok, 401, 'veriqa_session=x')).toBe('UNAUTHENTICATED');
    expect(await s.groups()).toHaveLength(0);
  });
});
