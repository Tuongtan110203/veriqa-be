import { sql } from 'drizzle-orm';
import {
  grepFor,
  grepForTag,
  MAX_GREP,
  testomatIdIn,
  withoutTags,
} from '../src/modules/executions/ci-selection';
import { ExecutionErrors } from '../src/modules/executions/executions.errors';
import { GithubCiClient } from '../src/modules/executions/github-ci-client';
import {
  TestomatClient,
  type TestomatTestItem,
} from '../src/modules/test-management/testomat-client';
import { createTestApp } from './test-app';

const item = (
  id: string,
  title: string,
  suiteId: string,
  state = 'automated',
): TestomatTestItem => ({
  id,
  title,
  cleanTitle: null,
  description: null,
  state,
  priority: 'normal',
  suiteId,
  tags: [],
  labels: [],
  code: null,
});

describe('grepFor', () => {
  // as Playwright reads --grep
  const picks = (grep: string, title: string) =>
    new RegExp(grep, 'gi').test(`authenticated e2e/a.spec.ts Login ${title}`);
  const only = (testomatTitle: string | null, testomatId: string | null) =>
    grepFor([{ code: 'SD12', testomatId, testomatTitle }]);

  it('finds a test by the code of its case, not by a longer one', () => {
    const grep = only(null, null);
    expect(picks(grep, 'Signs in @SD12')).toBe(true);
    expect(picks(grep, 'Signs in @SD12 @smoke')).toBe(true);
    expect(picks(grep, 'Signs in @SD123')).toBe(false);
    expect(picks(grep, 'Signs in SD12')).toBe(false);
  });

  it('finds a test by its Testomat.io tag, whatever its title', () => {
    for (const id of ['b25fe401', 'Tb25fe401']) {
      const grep = only('Fees - Verify Cards', id);
      expect(picks(grep, 'TC05: cards equal the fees @Tb25fe401')).toBe(true);
      expect(picks(grep, 'TC06: cards equal the fees @Tb25fe402')).toBe(false);
    }
  });

  it('finds a test without a tag by its whole title', () => {
    const grep = only('TC1: pays (USD) + fee?', 'aaaaaaaa');
    expect(picks(grep, 'TC1: pays (USD) + fee?')).toBe(true);
    expect(picks(grep, 'TC1: pays (USD) + fee? @smoke')).toBe(true);
    expect(picks(grep, 'TC1: pays (USD) + fee? twice')).toBe(false);
    expect(picks(grep, 'TC11: pays (USD) + fee?')).toBe(false);
  });

  it('shares the beginning of titles without mixing them up', () => {
    const grep = grepFor(
      ['A - B - one', 'A - B - two', 'A - C - three', 'four'].map(
        (testomatTitle, i) => ({
          code: `SD${i + 1}`,
          testomatId: null,
          testomatTitle,
        }),
      ),
    );
    for (const t of ['A - B - one', 'A - B - two', 'A - C - three', 'four'])
      expect(picks(grep, t)).toBe(true);
    for (const t of ['A - C - one', 'A - B - three', 'A - B - '])
      expect(picks(grep, t)).toBe(false);
    expect(grep.split('A - B - ')).toHaveLength(2);
  });

  it('still fits in a GitHub dispatch with a thousand tests', () => {
    const title = (i: number) =>
      `Security - Page ${i} - Verify A Rather Long Sentence About What Has To Happen ${i}`;
    const grep = grepFor(
      Array.from({ length: 1000 }, (_, i) => ({
        code: `SD${100_000 + i}`,
        testomatId: String(10_000_000 + i),
        testomatTitle: title(i),
      })),
    );
    expect(grep.length).toBeLessThan(MAX_GREP);
    expect(picks(grep, title(999))).toBe(true);
    expect(picks(grep, 'renamed @T10000999')).toBe(true);
    expect(picks(grep, title(1000))).toBe(false);
    expect(picks(grep, 'renamed @T10001000')).toBe(false);
  });

  it('finds the tests with a tag in the code, not those that only sound like it', () => {
    const grep = grepForTag('visual');
    for (const t of ['Fees @visual', 'Fees @visual @smoke', 'Fees @Visual'])
      expect(picks(grep, t)).toBe(true);
    for (const t of [
      'visual check of fees',
      'Fees @visually',
      'Fees @visual-draft',
      'Fees @visualổn',
    ])
      expect(picks(grep, t)).toBe(false);
    expect(picks(grepForTag('v1.2'), 'Fees @v1x2')).toBe(false);
  });

  it('reads the tag and the title of a result', () => {
    expect(testomatIdIn('TC05: cards @TB25FE401 @regression')).toBe('b25fe401');
    expect(testomatIdIn('TC05: cards @Tuesday')).toBeNull();
    expect(withoutTags('Mail a@b.c works @smoke @Tb25fe401')).toBe(
      'Mail a@b.c works',
    );
  });
});

describe('Running chosen suites in CI (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  const github = {
    sent: [] as { ref: string; inputs?: Record<string, string> }[],
    refuse: null as string | null,
    /** an older workflow: it does not declare the run_name input */
    nameless: false,
    listWorkflows: () => Promise.resolve([]),
    dispatchWorkflow(o: {
      ref: string;
      inputs?: Record<string, string>;
    }): Promise<void> {
      if (github.refuse)
        return Promise.reject(ExecutionErrors.githubError(github.refuse));
      if (github.nameless && o.inputs?.run_name)
        return Promise.reject(
          ExecutionErrors.githubError(
            'GitHub API error 422: Unexpected inputs provided: ["run_name"]',
          ),
        );
      github.sent.push({ ref: o.ref, inputs: o.inputs });
      return Promise.resolve();
    },
  };
  const testomat = {
    calls: 0 as number,
    getProjectInfo: () =>
      Promise.resolve({ id: 'p', title: 'P', framework: null, language: null }),
    listSuites: () =>
      Promise.resolve([
        {
          id: 'folder',
          title: 'Client',
          fileType: 'folder',
          parentId: null,
          testCount: 4,
          file: null,
          children: ['fees', 'login'].map((id) => ({
            id,
            title: id === 'fees' ? 'Fees' : 'Login',
            fileType: 'file',
            parentId: 'folder',
            testCount: 2,
            file: `tests/${id}.spec.ts`,
            children: [],
          })),
        },
      ]),
    listTestsForSuite(
      _: unknown,
      suiteId: string,
    ): Promise<TestomatTestItem[]> {
      testomat.calls++;
      return Promise.resolve(
        suiteId === 'fees'
          ? [
              item('b25fe401', 'Fees - Verify Cards', 'fees'),
              item('00000001', 'Fees - By hand', 'fees', 'manual'),
              item('00000002', 'TC01: Signs in', 'fees', 'manual'),
            ]
          : [
              item('b25fe402', 'TC01: Signs in', 'login'),
              item('b25fe403', 'TC02: Signs out', 'login'),
            ],
      );
    },
  };

  beforeAll(async () => {
    ctx = await createTestApp((b) =>
      b
        .overrideProvider(GithubCiClient)
        .useValue(github)
        .overrideProvider(TestomatClient)
        .useValue(testomat),
    );
  });
  afterAll(() => ctx.app.close());
  beforeEach(async () => {
    await ctx.reset();
    github.sent = [];
    github.refuse = null;
    testomat.calls = 0;
  });

  async function start({ ci = true } = {}) {
    const owner = await ctx.signUp('Owner', 'owner@veriqa.test');
    const post = (path: string, body: object = {}) =>
      ctx.http().post(path).set('Cookie', owner.cookie).send(body);
    const project = await post(`/workspaces/${owner.workspaceId}/projects`, {
      name: 'Savoy',
      key: 'SD',
    }).expect(201);
    const at = `/projects/${project.body.data.id as string}`;
    const projectId = project.body.data.id as string;
    if (ci)
      await ctx
        .http()
        .put(`${at}/ci-connection`)
        .set('Cookie', owner.cookie)
        .send({
          repoOwner: 'acme',
          repoName: 'web',
          githubToken: 'github_pat_1234567890',
        })
        .expect(200);
    await post(`${at}/testomat/import`, {
      apiToken: 'tstmt_token',
      testomatProjectId: 'p',
      suiteIds: ['folder'],
    }).expect(200);
    const get = async <T>(path: string) =>
      (await ctx.http().get(path).set('Cookie', owner.cookie).expect(200)).body
        .data as T;
    const suites = await get<{ id: string; name: string }[]>(`${at}/suites`);
    const suite = (name: string) => suites.find((s) => s.name === name)!.id;
    const trigger = (body: object) => post(`${at}/ci-connection/trigger`, body);
    testomat.calls = 0;
    return { owner, projectId, at, post, get, suite, trigger };
  }

  const picks = (title: string) =>
    new RegExp(github.sent[0].inputs!.grep, 'gi').test(
      `p f.spec.ts S ${title}`,
    );

  it('sends only the automated tests of the suite and names the run after it', async () => {
    const { trigger, suite, get, at } = await start();
    const res = await trigger({
      suiteIds: [suite('Fees')],
      branch: 'develop',
    }).expect(200);
    expect(res.body.data).toMatchObject({
      triggered: true,
      branch: 'develop',
      tests: 1,
      manual: 2,
    });
    expect(github.sent).toHaveLength(1);
    expect(github.sent[0].ref).toBe('develop');
    expect(Object.keys(github.sent[0].inputs!)).toEqual(['grep', 'run_name']);
    expect(github.sent[0].inputs!.run_name).toBe('Fees');
    expect(picks('TC05: other words @Tb25fe401')).toBe(true);
    expect(picks('Fees - By hand')).toBe(false);
    expect(picks('TC01: Signs in')).toBe(false);
    expect(testomat.calls).toBe(0);

    const run = await get<{ name: string; description: string }>(
      `${at}/runs/${res.body.data.runId as string}`,
    );
    expect(run).toMatchObject({ name: 'Fees', description: 'Suites: Fees' });
  });

  it('tells how many automated test cases a suite has', async () => {
    const { at, post, get, suite } = await start();
    await post(`${at}/suites`, { name: 'Manual' }).expect(201);
    const counts = async () =>
      Object.fromEntries(
        (
          await get<
            { name: string; caseCount: number; automatedCount: number }[]
          >(`${at}/suites`)
        ).map((s) => [s.name, [s.caseCount, s.automatedCount]]),
      );
    expect(await counts()).toEqual({
      Client: [0, 0],
      Fees: [3, 1],
      Login: [2, 2],
      Manual: [0, 0],
    });
    // a deleted case is not counted
    await ctx.db.execute(
      sql`update test_cases set deleted_at = now() where automated and suite_id = ${suite('Fees')}`,
    );
    expect((await counts()).Fees).toEqual([2, 0]);
    // a deprecated one is, but no run takes it
    await ctx.db.execute(
      sql`update test_cases set status = 'deprecated' where title = 'TC02: Signs out'`,
    );
    expect((await counts()).Login).toEqual([2, 1]);
  });

  it('runs chosen test cases, only of this project and not with a tag of the code', async () => {
    const { trigger, get, at, owner, post } = await start();
    const cases = await get<{ id: string; title: string }[]>(
      `${at}/test-cases`,
    );
    const id = cases.find((c) => c.title === 'TC02: Signs out')!.id;
    const res = await trigger({ testCaseIds: [id] }).expect(200);
    expect(res.body.data).toMatchObject({ tests: 1, manual: 0 });
    expect(picks('TC02: Signs out')).toBe(true);
    expect(picks('TC01: Signs in')).toBe(false);

    const mixed = await trigger({ testCaseIds: [id], codeTag: 'x' }).expect(
      400,
    );
    expect(mixed.body.error.code).toBe('CI_SELECTION_MIXED');
    await trigger({ testCaseIds: ['nope'] }).expect(400);
    await trigger({ testCaseIds: [id, id] }).expect(400);

    const other = await post(`/workspaces/${owner.workspaceId}/projects`, {
      name: 'Other',
      key: 'OT',
    }).expect(201);
    const foreign = await post(
      `/projects/${other.body.data.id as string}/test-cases`,
      { title: 'Foreign case' },
    ).expect(201);
    const refused = await trigger({
      testCaseIds: [id, foreign.body.data.id as string],
    }).expect(404);
    expect(refused.body.error.code).toBe('TEST_CASE_NOT_FOUND');
    expect(github.sent).toHaveLength(1);
  });

  it('includes the suites below a folder', async () => {
    const { trigger, suite } = await start();
    const res = await trigger({ suiteIds: [suite('Client')] }).expect(200);
    expect(res.body.data).toMatchObject({ tests: 3, manual: 2 });
    for (const t of [
      'x @Tb25fe401',
      'TC01: Signs in',
      'TC02: Signs out @smoke',
    ])
      expect(picks(t)).toBe(true);
  });

  it('runs the automated tests with a tag, wherever they are, and names the run after it', async () => {
    const { trigger, suite, get, at, post } = await start();
    const cases = await get<{ id: string; title: string }[]>(
      `${at}/test-cases`,
    );
    const idOf = (title: string) => cases.find((c) => c.title === title)!.id;
    await post(`${at}/test-cases/bulk`, {
      ids: [idOf('Fees - Verify Cards'), idOf('Fees - By hand')],
      patch: { addTags: ['wyden'] },
    }).expect(200);
    await post(`${at}/test-cases/bulk`, {
      ids: [idOf('TC02: Signs out')],
      patch: { addTags: ['wyden', 'smoke'] },
    }).expect(200);
    expect(
      (
        await get<
          { name: string; caseCount: number; automatedCount: number }[]
        >(`${at}/tags`)
      ).filter((x) => ['smoke', 'wyden'].includes(x.name)),
    ).toMatchObject([
      { name: 'smoke', caseCount: 1, automatedCount: 1 },
      { name: 'wyden', caseCount: 3, automatedCount: 2 },
    ]);

    // names are found in any case, as everywhere
    const res = await trigger({ tags: ['Wyden'] }).expect(200);
    expect(res.body.data).toMatchObject({ tests: 2, manual: 1 });
    expect(picks('TC05: other words @Tb25fe401')).toBe(true);
    expect(picks('TC02: Signs out')).toBe(true);
    expect(picks('TC01: Signs in')).toBe(false);
    expect(
      await get(`${at}/runs/${res.body.data.runId as string}`),
    ).toMatchObject({ name: '@Wyden', description: 'Tags: Wyden' });

    // with suites: both
    const both = await trigger({
      tags: ['smoke'],
      suiteIds: [suite('Fees')],
    }).expect(200);
    expect(both.body.data).toMatchObject({ tests: 2, manual: 2 });
    expect(
      await get(`${at}/runs/${both.body.data.runId as string}`),
    ).toMatchObject({
      name: 'Fees, @smoke',
      description: 'Suites: Fees · Tags: smoke',
    });

    expect(
      (await trigger({ tags: ['nothing'] }).expect(400)).body.error.code,
    ).toBe('CI_SELECTION_EMPTY');
    expect(
      (await trigger({ tags: ['x'.repeat(41)] }).expect(400)).body.error.code,
    ).toBe('VALIDATION_FAILED');
  });

  it('learns the test ids of an import made before Veriqa kept them, once', async () => {
    const { trigger, suite } = await start();
    await ctx.db.execute(sql`update suites set testomat_id = null`);
    await ctx.db.execute(
      sql`update test_cases set external_source = null, external_key = null, testomat_suite_id = null`,
    );
    await trigger({ suiteIds: [suite('Fees')] }).expect(200);
    expect(picks('TC05: other words @Tb25fe401')).toBe(true);
    // the chosen suite only
    expect(testomat.calls).toBe(1);
    await trigger({ suiteIds: [suite('Fees')] }).expect(200);
    expect(testomat.calls).toBe(1);
  });

  it('links the results to the cases by Testomat.io tag or title, and keeps the name of the run', async () => {
    const { owner, trigger, suite, post, get, at, projectId } = await start();
    const { body } = await trigger({ suiteIds: [suite('Client')] }).expect(200);
    const key = await post(`/workspaces/${owner.workspaceId}/api-tokens`, {
      name: 'CI',
      scopes: ['results:write'],
      projectId,
    }).expect(201);
    const ci = (path: string, data: object) =>
      ctx
        .http()
        .post(`/ingest/projects/${projectId}/runs${path}`)
        .set('Authorization', `Bearer ${key.body.data.token as string}`)
        .send(data);
    const opened = await ci('', {
      name: 'Playwright run',
      branch: 'main',
    }).expect(201);
    expect(opened.body.data).toMatchObject({
      id: body.data.runId,
      name: 'Client',
      description: 'Suites: Client',
    });
    await ci(`/${body.data.runId as string}/results`, {
      results: [
        { title: 'TC05: other words @Tb25fe401 @regression', status: 'passed' },
        { title: 'TC01: Signs in @smoke', status: 'failed' },
        { title: 'authenticate user', status: 'passed' },
      ],
    }).expect(201);
    const cases = await get<
      { title: string; lastResult: string; automated: boolean }[]
    >(`${at}/test-cases`);
    expect(
      Object.fromEntries(
        cases.map((c) => [
          `${c.title}${c.automated ? '' : ' (manual)'}`,
          c.lastResult,
        ]),
      ),
    ).toEqual({
      'Fees - Verify Cards': 'passed',
      'Fees - By hand (manual)': 'not_run',
      'TC01: Signs in (manual)': 'not_run',
      'TC01: Signs in': 'failed',
      'TC02: Signs out': 'not_run',
    });
  });

  it('links earlier results once their test case is there', async () => {
    const { owner, projectId, at, post, get } = await start();
    const other = await post(`/workspaces/${owner.workspaceId}/projects`, {
      name: 'Other',
      key: 'OT',
    }).expect(201);
    const otherId = other.body.data.id as string;
    let n = 0;
    const run = async (
      project: string,
      daysAgo: number,
      results: [string, string, string?][],
    ) => {
      const [{ id }] = (
        await ctx.db.execute<{ id: string }>(sql`
          insert into test_runs (project_id, number, name, kind, status, trigger, environment, created_at)
          values (${project}, ${++n + 100}, 'Old', 'automated', 'passed', 'ci', 'staging', now() - make_interval(days => ${daysAgo}::int))
          returning id`)
      ).rows;
      for (const [title, status, code] of results)
        await ctx.db.execute(sql`
          insert into test_results (run_id, project_id, title, status, case_code, executed_at)
          values (${id}, ${project}, ${title}, ${status}, ${code ?? null}, now() - make_interval(days => ${daysAgo}::int))`);
      return id;
    };
    const linked = async (runId: string) =>
      Object.fromEntries(
        (
          await ctx.db.execute<{ title: string; case_title: string | null }>(
            sql`select r.title, c.title as case_title from test_results r left join test_cases c on c.id = r.test_case_id and c.project_id = r.project_id and r.case_code = 'SD' || c.number where r.run_id = ${runId}`,
          )
        ).rows.map((r) => [r.title, r.case_title]),
      );
    const cases = await get<{ id: string; code: string; title: string }[]>(
      `${at}/test-cases`,
    );
    const signsOut = cases.find((c) => c.title === 'TC02: Signs out')!;

    const recent = await run(projectId, 3, [
      ['TC01: Signs in @smoke', 'failed'],
      ['other words @Tb25fe401', 'passed'],
      ['named by code', 'passed', signsOut.code.toLowerCase()],
      ['authenticate user', 'passed'],
    ]);
    const old = await run(projectId, 91, [['TC01: Signs in', 'passed']]);
    const foreign = await run(otherId, 3, [['TC01: Signs in', 'passed']]);

    // an import looks at them, also one that brings nothing new
    await post(`${at}/testomat/import`, { suiteIds: ['folder'] }).expect(200);
    const all = {
      'TC01: Signs in @smoke': 'TC01: Signs in',
      'other words @Tb25fe401': 'Fees - Verify Cards',
      'named by code': 'TC02: Signs out',
      'authenticate user': null,
    };
    expect(await linked(recent)).toEqual(all);
    expect(await linked(old)).toEqual({ 'TC01: Signs in': null });
    expect(await linked(foreign)).toEqual({ 'TC01: Signs in': null });
    const after = await get<
      { title: string; automated: boolean; lastResult: string }[]
    >(`${at}/test-cases`);
    expect(
      after.find((c) => c.title === 'TC01: Signs in' && c.automated)!
        .lastResult,
    ).toBe('failed');

    // and so does the end of any CI run
    const late = await run(projectId, 2, [['TC02: Signs out', 'passed']]);
    const key = await post(`/workspaces/${owner.workspaceId}/api-tokens`, {
      name: 'CI',
      scopes: ['results:write'],
      projectId,
    }).expect(201);
    const auth = `Bearer ${key.body.data.token as string}`;
    const runs = `/ingest/projects/${projectId}/runs`;
    const opened = await ctx
      .http()
      .post(runs)
      .set('Authorization', auth)
      .send({ name: 'CI' })
      .expect(201);
    await ctx
      .http()
      .patch(`${runs}/${opened.body.data.id as string}/finish`)
      .set('Authorization', auth)
      .send({})
      .expect(200);
    expect(await linked(late)).toEqual({
      'TC02: Signs out': 'TC02: Signs out',
    });
  });

  it('runs the workflow as it is without suites', async () => {
    const { trigger } = await start();
    for (const body of [{}, { suiteIds: [] }]) await trigger(body).expect(200);
    expect(github.sent.map((s) => s.inputs)).toEqual([undefined, undefined]);
  });

  it('runs a tag of the code, also when no test case has it', async () => {
    const { trigger, suite, get, at } = await start();
    const res = await trigger({ codeTag: ' @visual ', branch: 'dev' }).expect(
      200,
    );
    expect(github.sent).toEqual([
      {
        ref: 'dev',
        inputs: { grep: grepForTag('visual'), run_name: '@visual' },
      },
    ]);
    expect(
      await get(`${at}/runs/${res.body.data.runId as string}`),
    ).toMatchObject({
      name: '@visual',
      description: 'Tag in the code: @visual',
      status: 'queued',
    });
    await trigger({ codeTag: 'x'.repeat(60), suiteIds: [] }).expect(200);

    // nothing below may start a run
    github.sent = [];
    for (const codeTag of [
      '',
      '@',
      '  ',
      '@a @b',
      '@a|@b',
      '.*',
      'x'.repeat(61),
      5,
    ])
      expect((await trigger({ codeTag }).expect(400)).body.error.code).toBe(
        'VALIDATION_FAILED',
      );
    for (const more of [{ suiteIds: [suite('Fees')] }, { tags: ['smoke'] }])
      expect(
        (await trigger({ codeTag: 'visual', ...more }).expect(400)).body.error
          .code,
      ).toBe('CI_SELECTION_MIXED');
    github.refuse = 'Unexpected inputs provided: ["grep"]';
    expect(
      (await trigger({ codeTag: 'visual' }).expect(409)).body.error.code,
    ).toBe('WORKFLOW_INPUT_MISSING');
    expect(github.sent).toEqual([]);
    expect(await get(`${at}/runs`)).toHaveLength(2);
  });

  it('runs a tag of test cases that the code does not know', async () => {
    const { trigger, get, post, at } = await start();
    const cases = await get<{ id: string; title: string }[]>(
      `${at}/test-cases`,
    );
    const tag = (title: string, addTags: string[]) =>
      post(`${at}/test-cases/bulk`, {
        ids: [cases.find((c) => c.title === title)!.id],
        patch: { addTags },
      }).expect(200);
    await tag('TC02: Signs out', ['core', 'must run']);
    await tag('Fees - By hand', ['core', 'on paper']);

    await trigger({ codeTag: '@Core' }).expect(200);
    expect(picks('TC02: Signs out')).toBe(true);
    expect(picks('anything @core')).toBe(true);
    expect(picks('Fees - By hand')).toBe(false);
    expect(picks('TC01: Signs in')).toBe(false);
    // no tag in the code has a space
    await trigger({ codeTag: 'must run' }).expect(200);
    expect(github.sent[1].inputs!.grep).not.toContain('must run');
    for (const codeTag of ['on paper', 'not there'])
      expect((await trigger({ codeTag }).expect(400)).body.error.code).toBe(
        'CI_SELECTION_EMPTY',
      );
  });

  it('starts a tag also when Testomat.io does not answer', async () => {
    const { trigger, get, post, at } = await start();
    const [any] = await get<{ id: string }[]>(`${at}/test-cases`);
    await post(`${at}/test-cases/bulk`, {
      ids: [any.id],
      patch: { addTags: ['core'], automated: true },
    }).expect(200);
    await ctx.db.execute(sql`update suites set testomat_id = null`);
    await ctx.db.execute(
      sql`update test_cases set external_source = null, external_key = null, testomat_suite_id = null`,
    );
    const { listSuites } = testomat;
    testomat.listSuites = () => Promise.reject(new Error('down'));
    try {
      await trigger({ codeTag: 'core' }).expect(200);
    } finally {
      testomat.listSuites = listSuites;
    }
    expect(picks('x @core')).toBe(true);
  });

  it('lists the tags of automated cases and those runs were started for', async () => {
    const { trigger, get, post, at } = await start();
    const cases = await get<{ id: string; title: string }[]>(
      `${at}/test-cases`,
    );
    const tag = (title: string, addTags: string[]) =>
      post(`${at}/test-cases/bulk`, {
        ids: cases.filter((c) => c.title === title).map((c) => c.id),
        patch: { addTags },
      }).expect(200);
    await tag('TC01: Signs in', ['smoke']); // one automated, one by hand
    await tag('Fees - By hand', ['paper']);
    const list = () => get(`${at}/ci-connection/tags`);
    expect(await list()).toEqual([{ name: 'smoke', tests: 1 }]);

    for (const codeTag of ['visual', 'Smoke', 'typo'])
      await trigger({ codeTag }).expect(200);
    // a run that found nothing teaches no tag
    expect(await list()).toEqual([{ name: 'smoke', tests: 1 }]);
    await ctx.db.execute(
      sql`update test_runs set total = 3 where name <> '@typo'`,
    );
    expect(await list()).toEqual([
      { name: 'smoke', tests: 1 },
      { name: 'visual', tests: null },
    ]);
    await ctx.db.execute(
      sql`update test_runs set created_at = now() - interval '91 days'`,
    );
    expect(await list()).toEqual([{ name: 'smoke', tests: 1 }]);

    const outsider = await ctx.signUp('Out', 'out@veriqa.test');
    await ctx
      .http()
      .get(`${at}/ci-connection/tags`)
      .set('Cookie', outsider.cookie)
      .expect(404);
  });

  it('starts a workflow that cannot take the name of the run', async () => {
    const { trigger, suite, at, get } = await start();
    github.nameless = true;
    try {
      await trigger({ suiteIds: [suite('Fees')] }).expect(200);
    } finally {
      github.nameless = false;
    }
    expect(github.sent.map((s) => Object.keys(s.inputs!))).toEqual([['grep']]);
    expect(await get(`${at}/runs`)).toHaveLength(1);
  });

  it('refuses what cannot run, and leaves no run behind', async () => {
    const { trigger, suite, post, at, get } = await start();
    const code = (r: { body: { error: { code: string } } }) =>
      r.body.error.code;
    const manual = await post(`${at}/suites`, { name: 'Manual' }).expect(201);
    expect(
      code(await trigger({ suiteIds: [manual.body.data.id] }).expect(400)),
    ).toBe('CI_SELECTION_EMPTY');
    // a suite that is not in the project
    expect(
      code(
        await trigger({
          suiteIds: ['01a2bb99-62ab-7843-961d-85712b37b0fc'],
        }).expect(400),
      ),
    ).toBe('CI_SELECTION_EMPTY');
    expect(code(await trigger({ suiteIds: ['x'] }).expect(400))).toBe(
      'VALIDATION_FAILED',
    );
    github.refuse = 'Unexpected inputs provided: ["grep"]';
    expect(code(await trigger({ suiteIds: [suite('Fees')] }).expect(409))).toBe(
      'WORKFLOW_INPUT_MISSING',
    );
    expect(await get(`${at}/runs`)).toEqual([]);
  });

  it('needs a connected repository', async () => {
    const { trigger, suite } = await start({ ci: false });
    const res = await trigger({ suiteIds: [suite('Fees')] }).expect(404);
    expect(res.body.error.code).toBe('CI_NOT_CONNECTED');
  });

  describe('through the MCP server', () => {
    async function connect(scopes = ['mcp:run'], opts: { ci?: boolean } = {}) {
      const base = await start(opts);
      await ctx
        .http()
        .patch(`/workspaces/${base.owner.workspaceId}/mcp`)
        .set('Cookie', base.owner.cookie)
        .send({ enabled: true, permission: 'write' })
        .expect(200);
      const created = await base
        .post(`/workspaces/${base.owner.workspaceId}/api-tokens`, {
          name: 'Slack bot',
          scopes,
        })
        .expect(201);
      const run = async (args: object) => {
        const res = await ctx
          .http()
          .post('/mcp')
          .set('Authorization', `Bearer ${created.body.data.token as string}`)
          .set('Accept', 'application/json, text/event-stream')
          .send({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'runs', arguments: { project: 'SD', ...args } },
          })
          .expect(200);
        const { isError, content } = res.body.result as {
          isError?: boolean;
          content: { text: string }[];
        };
        const text = content[0].text;
        return {
          text,
          data: (isError ? null : JSON.parse(text)) as Record<
            string,
            unknown
          > | null,
        };
      };
      const trigger = (args: object = {}) =>
        run({ command: 'trigger_ci', ...args });
      return { ...base, run, trigger };
    }

    it('starts only the named suite and returns a run that can be read', async () => {
      const { trigger, run } = await connect();
      const { data } = await trigger({ suites: ['login'], branch: 'develop' });
      expect(data).toMatchObject({
        triggered: true,
        branch: 'develop',
        name: 'Login',
        tests: 2,
        manual: 0,
      });
      expect(github.sent).toHaveLength(1);
      expect(github.sent[0].ref).toBe('develop');
      expect(picks('TC01: Signs in')).toBe(true);
      expect(picks('Fees - Verify Cards @Tb25fe401')).toBe(false);

      const read = await run({ command: 'get', run: String(data!.run) });
      expect(read.data).toMatchObject({ id: data!.runId, status: 'queued' });
    });

    it('takes suite ids, folders, repeated names and tags', async () => {
      const { trigger, suite, at, post, get } = await connect();
      expect(
        (await trigger({ suites: [suite('Fees'), 'Fees'] })).data,
      ).toMatchObject({ name: 'Fees', tests: 1 });
      expect((await trigger({ suites: ['Client'] })).data).toMatchObject({
        tests: 3,
      });

      const cases = await get<{ id: string; title: string }[]>(
        `${at}/test-cases`,
      );
      await post(`${at}/test-cases/bulk`, {
        ids: [cases.find((c) => c.title === 'TC02: Signs out')!.id],
        patch: { addTags: ['smoke'] },
      }).expect(200);
      expect((await trigger({ tags: ['@Smoke'] })).data).toMatchObject({
        name: '@smoke',
        tests: 1,
      });
      expect(
        (await trigger({ suites: ['Fees'], tags: ['smoke'] })).data,
      ).toMatchObject({ tests: 2 });
    });

    it('starts one test case, several, or some next to a suite', async () => {
      const { trigger, run, at, get } = await connect();
      const cases = await get<{ code: string; title: string }[]>(
        `${at}/test-cases`,
      );
      const code = (title: string) =>
        cases.find((c) => c.title === title)!.code;
      const out = code('TC02: Signs out');

      const one = await trigger({ tests: [out, out.toLowerCase()] });
      expect(one.data).toMatchObject({
        name: `${out} TC02: Signs out`,
        tests: 1,
        manual: 0,
      });
      expect(picks('TC02: Signs out')).toBe(true);
      expect(picks('TC01: Signs in')).toBe(false);
      const read = await run({ command: 'get', run: String(one.data!.run) });
      expect(read.data).toMatchObject({
        description: `Tests: ${out} TC02: Signs out`,
      });

      const fees = code('Fees - Verify Cards');
      expect((await trigger({ tests: [out, fees] })).data).toMatchObject({
        tests: 2,
      });
      expect(
        (await trigger({ suites: ['Fees'], tests: [out] })).data,
      ).toMatchObject({ name: `Fees, ${out} TC02: Signs out`, tests: 2 });
    });

    it('does not start a test that cannot run in CI', async () => {
      const { trigger, at, get } = await connect();
      const cases = await get<{ id: string; code: string; title: string }[]>(
        `${at}/test-cases`,
      );
      const find = (title: string) => cases.find((c) => c.title === title)!;
      expect(
        (await trigger({ tests: [find('Fees - By hand').code] })).text,
      ).toMatch(/^CI_SELECTION_EMPTY/);
      const out = find('TC02: Signs out');
      await ctx.db.execute(
        sql`update test_cases set status = 'deprecated' where id = ${out.id}`,
      );
      expect((await trigger({ tests: [out.code] })).text).toMatch(
        /^TEST_CASE_NOT_FOUND/,
      );
      expect(github.sent).toEqual([]);
    });

    it('without a choice runs what the workflow runs by default', async () => {
      const { trigger } = await connect();
      expect((await trigger()).data).toMatchObject({ branch: 'main' });
      expect(github.sent).toEqual([{ ref: 'main', inputs: undefined }]);
    });

    it('never falls back to the default tests when the choice cannot be used', async () => {
      const { trigger, at, post } = await connect();
      await post(`${at}/suites`, { name: 'By hand' }).expect(201);
      await post(`${at}/suites`, { name: 'Login' }).expect(201);
      for (const [args, error] of [
        [{ suites: ['Nope'] }, /^SUITE_NOT_FOUND/],
        [{ suites: ['Login'] }, /id/], // two suites have this name
        [{ suites: ['none'] }, /^VALIDATION_FAILED/],
        [{ suites: [] }, /^VALIDATION_FAILED/],
        [{ tags: [] }, /^VALIDATION_FAILED/],
        [{ tags: ['nope'] }, /^TAG_NOT_FOUND/],
        [{ suites: ['Fees'], tags: ['nope'] }, /^TAG_NOT_FOUND/],
        [{ tests: [] }, /^VALIDATION_FAILED/],
        [{ tests: ['nope'] }, /^VALIDATION_FAILED/],
        [{ tests: ['SD1'] }, /^TEST_CASE_NOT_FOUND/],
        [{ suites: ['Fees'], tests: ['SD1'] }, /^TEST_CASE_NOT_FOUND/],
        [{ all: true }, /^VALIDATION_FAILED/],
        [{ suites: ['By hand'] }, /^CI_SELECTION_EMPTY/],
      ] as [object, RegExp][]) {
        const res = await trigger(args);
        expect(res.data).toBeNull();
        expect(res.text).toMatch(error);
      }
      expect(github.sent).toEqual([]);
    });

    it('does not find a suite of another project', async () => {
      const { trigger, post, owner } = await connect();
      const other = await post(`/workspaces/${owner.workspaceId}/projects`, {
        name: 'Other',
        key: 'OT',
      }).expect(201);
      const foreign = await post(
        `/projects/${other.body.data.id as string}/suites`,
        { name: 'Secret' },
      ).expect(201);
      for (const ref of ['Secret', foreign.body.data.id as string])
        expect((await trigger({ suites: [ref] })).text).toMatch(
          /^SUITE_NOT_FOUND/,
        );
      expect(github.sent).toEqual([]);
    });

    it('refuses a read-only token and a project without CI', async () => {
      const reader = await connect(['mcp:read']);
      expect((await reader.trigger({ suites: ['Fees'] })).data).toBeNull();
      expect(github.sent).toEqual([]);

      await ctx.reset();
      const { trigger } = await connect(['mcp:run'], { ci: false });
      expect((await trigger({ suites: ['Fees'] })).text).toMatch(
        /^CI_NOT_CONNECTED/,
      );
    });
  });
});
