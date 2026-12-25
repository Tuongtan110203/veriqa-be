import { sql } from 'drizzle-orm';
import {
  failureSignature,
  failureSimilarity,
  SIMILAR_ENOUGH,
} from '../src/modules/failure-analysis/services/failure-clustering.service';
import { createTestApp, type ErrorBody } from './test-app';

jest.setTimeout(90_000);

const REPLY = {
  title: 'Checkout total is wrong',
  classification: 'product_bug',
  confidence: 0.9,
  evidence: [
    {
      label: 'Wrong total',
      detail: 'Expected 120, got 100',
      source: 'errorMessage',
    },
  ],
  hypotheses: [
    {
      title: 'Discount applied twice',
      detail: 'The cart applies the coupon twice.',
      confidence: 0.8,
    },
  ],
  investigationSteps: ['Check the coupon service'],
  fixes: [
    { title: 'Apply once', detail: 'Guard the coupon.', target: 'cart.ts' },
  ],
};

type Result = {
  title: string;
  status: 'passed' | 'failed' | 'flaky';
  retries?: number;
  errorMessage?: string;
  stackTrace?: string;
};

describe('AI Failure Analysis — grouping by itself, regressions, retries, richer AI input', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.app.close();
  });
  beforeEach(async () => {
    await t.reset();
  });

  async function setup() {
    const owner = await t.signUp('Owner', 'owner@veriqa.test');
    const p = await t
      .http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'SHOP', name: 'Shop' })
      .expect(201);
    const projectId = p.body.data.id as string;
    const join = async (name: string, role: string) => {
      const u = await t.signUp(name, `${name.toLowerCase()}@veriqa.test`);
      await t.db.execute(
        sql`insert into workspace_members (workspace_id, user_id, role) values (${owner.workspaceId}, ${u.userId}, ${role})`,
      );
      return u;
    };
    const member = await join('Mia', 'member');
    const viewer = await join('Vera', 'viewer');
    const tok = await t
      .http()
      .post(`/workspaces/${owner.workspaceId}/api-tokens`)
      .set('Cookie', owner.cookie)
      .send({ name: 'CI', projectId, scopes: ['results:write'] })
      .expect(201);
    return {
      owner,
      member,
      viewer,
      projectId,
      token: tok.body.data.token as string,
    };
  }
  type Ctx = Awaited<ReturnType<typeof setup>>;

  /** Sends a CI run; the server groups its failures by itself after it finishes. */
  async function ciRun(c: Ctx, results: Result[]) {
    const auth = { Authorization: `Bearer ${c.token}` };
    const run = await t
      .http()
      .post(`/ingest/projects/${c.projectId}/runs`)
      .set(auth)
      .send({
        name: 'Nightly',
        environment: 'staging',
        branch: 'main',
        commitSha: 'abc123def456',
      })
      .expect(201);
    const runId = run.body.data.id as string;
    await t
      .http()
      .post(`/ingest/projects/${c.projectId}/runs/${runId}/results`)
      .set(auth)
      .send({ results })
      .expect(201);
    await t
      .http()
      .patch(`/ingest/projects/${c.projectId}/runs/${runId}/finish`)
      .set(auth)
      .send({ durationMs: 1000 })
      .expect(200);
    return runId;
  }

  const clusters = async (c: Ctx, query = '') =>
    (
      await t
        .http()
        .get(`/projects/${c.projectId}/failures?pageSize=100${query}`)
        .set('Cookie', c.owner.cookie)
        .expect(200)
    ).body.data as {
      id: string;
      code: string;
      status: string;
      occurrences: number;
      regressions: number;
      regressedAt: string | null;
      aiJobId: string | null;
      classification: string | null;
      bugs: { code: string }[];
      passedSince: number;
    }[];

  /** The grouping after a CI run is not awaited by the CI call. */
  async function settle(check: () => Promise<boolean>) {
    for (let i = 0; i < 40; i++) {
      if (await check()) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('the background work did not finish');
  }

  const total = (msg: string, line: number): Result => ({
    title: `Checkout total ${line}`,
    status: 'failed',
    errorMessage: msg,
    stackTrace: `Error: ${msg}\n    at checkTotal (tests/checkout.spec.ts:${line}:5)`,
  });

  it('compares failures by how alike they are, never across places', () => {
    const a = failureSignature(
      'Error: expect(received).toBe(expected)\nExpected: 120\nReceived: 100',
      'at checkTotal (tests/checkout.spec.ts:12:5)',
    );
    const b = failureSignature(
      'Error: expect(received).toBe(expected)\nExpected: 99\nReceived: 98',
      'at checkTotal (tests/checkout.spec.ts:40:9)',
    );
    const elsewhere = failureSignature(
      'Error: expect(received).toBe(expected)\nExpected: 120\nReceived: 100',
      'at checkTax (tests/tax.spec.ts:12:5)',
    );
    expect(failureSimilarity(a, b)).toBeGreaterThanOrEqual(SIMILAR_ENOUGH);
    expect(failureSimilarity(a, elsewhere)).toBe(0);
    const other = failureSignature(
      'TimeoutError: page.click: Timeout 30000ms exceeded',
      'at checkTotal (tests/checkout.spec.ts:12:5)',
    );
    expect(failureSimilarity(a, other)).toBeLessThan(SIMILAR_ENOUGH);
  });

  it('groups a finished CI run by itself, counting only the last attempt of a retried test', async () => {
    const c = await setup();
    const runId = await ciRun(c, [
      // kept failing: one occurrence, not two
      { ...total('Error: total wrong', 12), retries: 0 },
      { ...total('Error: total wrong', 12), retries: 1 },
      // failed once, passed on retry: flaky, not a failure
      {
        title: 'Login',
        status: 'failed',
        retries: 0,
        errorMessage: 'TimeoutError: waiting for login',
        stackTrace: 'at login (tests/login.spec.ts:3:1)',
      },
      { title: 'Login', status: 'flaky', retries: 1 },
    ]);
    await settle(async () => (await clusters(c)).length > 0);
    const list = await clusters(c, `&runId=${runId}`);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      occurrences: 1,
      aiJobId: null,
      status: 'new',
    });

    // pressing Analyze afterwards does not create a second cluster nor count twice
    t.llm.fallback = () => ({
      json: REPLY,
      model: 'm',
      inputTokens: 1,
      outputTokens: 1,
    });
    const res = await t
      .http()
      .post(`/projects/${c.projectId}/runs/${runId}/analyze-failures`)
      .set('Cookie', c.owner.cookie)
      .send({})
      .expect(200);
    expect(res.body.data).toMatchObject({
      clusteredCount: 1,
      analyzedCount: 1,
      pending: 0,
    });
    expect((await clusters(c))[0].occurrences).toBe(1);

    // the AI saw the test's history, the commit and the attempt, not only the error
    const prompt = JSON.parse(t.llm.calls.at(-1)!.user) as Record<
      string,
      unknown
    >;
    expect(prompt).toHaveProperty('testHistory');
    expect(prompt).toHaveProperty('steps');
    expect(JSON.stringify(prompt.recentOccurrences)).toContain('abc123def456');
  });

  it('joins a failure worded a little differently to its root cause', async () => {
    const c = await setup();
    await ciRun(c, [
      total(
        'Error: expect(received).toBe(expected)\nExpected: 120\nReceived: 100',
        12,
      ),
    ]);
    await settle(async () => (await clusters(c)).length === 1);
    await ciRun(c, [
      total(
        'Error: expect(received).toBe(expected)\nExpected: 99\nReceived: 98',
        30,
      ),
    ]);
    await settle(async () => (await clusters(c))[0].occurrences === 2);
    expect(await clusters(c)).toHaveLength(1);
  });

  it('reopens a resolved cluster that fails again and tells who resolved it', async () => {
    const c = await setup();
    await ciRun(c, [total('Error: total wrong', 12)]);
    await settle(async () => (await clusters(c)).length === 1);
    const [first] = await clusters(c);
    await t
      .http()
      .patch(`/projects/${c.projectId}/failures/${first.id}`)
      .set('Cookie', c.member.cookie)
      .send({ status: 'resolved' })
      .expect(200);

    await ciRun(c, [total('Error: total wrong', 12)]);
    await settle(async () => (await clusters(c))[0].status === 'new');
    const [again] = await clusters(c);
    expect(again).toMatchObject({
      id: first.id,
      regressions: 1,
      occurrences: 2,
    });
    expect(again.regressedAt).toBeTruthy();
    const inbox = await t
      .http()
      .get(`/workspaces/${c.owner.workspaceId}/inbox`)
      .set('Cookie', c.member.cookie)
      .expect(200);
    expect(
      (inbox.body.data.items as { title: string }[]).map((i) => i.title),
    ).toContain('A resolved failure is failing again');

    // an ignored one stays ignored
    await t
      .http()
      .patch(`/projects/${c.projectId}/failures/${first.id}`)
      .set('Cookie', c.member.cookie)
      .send({ status: 'ignored' })
      .expect(200);
    await ciRun(c, [total('Error: total wrong', 12)]);
    await settle(async () => (await clusters(c))[0].occurrences === 3);
    expect((await clusters(c))[0].status).toBe('ignored');
  });

  it('explains new failures by itself when an admin switched it on, and keeps a class a person chose', async () => {
    const c = await setup();
    const url = `/projects/${c.projectId}/failures/settings`;
    const view = await t
      .http()
      .get(url)
      .set('Cookie', c.viewer.cookie)
      .expect(200);
    expect(view.body.data).toEqual({
      autoAnalyzeWithAi: false,
      enabledBy: null,
      maxGroupsPerRun: 10,
    });
    const refused = await t
      .http()
      .patch(url)
      .set('Cookie', c.member.cookie)
      .send({ autoAnalyzeWithAi: true })
      .expect(403);
    expect((refused.body as ErrorBody).error.code).toBeDefined();
    await t
      .http()
      .patch(url)
      .set('Cookie', c.owner.cookie)
      .send({ autoAnalyzeWithAi: 'yes' })
      .expect(400);
    await t
      .http()
      .patch(url)
      .set('Cookie', c.owner.cookie)
      .send({ autoAnalyzeWithAi: true })
      .expect(200);

    t.llm.fallback = () => ({
      json: REPLY,
      model: 'm',
      inputTokens: 1,
      outputTokens: 1,
    });
    const runId = await ciRun(c, [total('Error: total wrong', 12)]);
    await settle(async () => !!(await clusters(c))[0]?.aiJobId);
    expect((await clusters(c))[0].classification).toBe('product_bug');
    await settle(async () => {
      const inbox = await t
        .http()
        .get(`/workspaces/${c.owner.workspaceId}/inbox`)
        .set('Cookie', c.owner.cookie)
        .expect(200);
      return (inbox.body.data.items as { title: string; href: string }[]).some(
        (i) =>
          i.title === 'Failures of a CI run were analyzed' &&
          i.href.includes(runId),
      );
    });

    // a person says it is test data: re-analyzing explains it but does not overrule them
    const [cl] = await clusters(c);
    await t
      .http()
      .patch(`/projects/${c.projectId}/failures/${cl.id}`)
      .set('Cookie', c.member.cookie)
      .send({ classification: 'test_data' })
      .expect(200);
    await t
      .http()
      .post(`/projects/${c.projectId}/failures/${cl.id}/analyze`)
      .set('Cookie', c.member.cookie)
      .send({})
      .expect(200);
    expect((await clusters(c))[0].classification).toBe('test_data');
    expect(JSON.parse(t.llm.calls.at(-1)!.user)).toMatchObject({
      personClassification: 'test_data',
    });

    // once the admin who switched it on is no longer an admin, nothing is explained in their name
    await t
      .http()
      .patch(url)
      .set('Cookie', c.owner.cookie)
      .send({ autoAnalyzeWithAi: false })
      .expect(200);
    const off = await t
      .http()
      .get(url)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(off.body.data).toEqual({
      autoAnalyzeWithAi: false,
      enabledBy: null,
      maxGroupsPerRun: 10,
    });
  });

  it('explains as many groups per CI run as the project allows, the rest on the next run', async () => {
    const c = await setup();
    const url = `/projects/${c.projectId}/failures/settings`;
    const patch = (cookie: string, body: object) =>
      t.http().patch(url).set('Cookie', cookie).send(body);
    for (const maxGroupsPerRun of [0, 51, 2.5, '7', null]) {
      const res = await patch(c.owner.cookie, { maxGroupsPerRun }).expect(400);
      expect((res.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
    }
    await patch(c.member.cookie, { maxGroupsPerRun: 3 }).expect(403);
    for (const maxGroupsPerRun of [1, 50])
      await patch(c.owner.cookie, { maxGroupsPerRun }).expect(200);
    await patch(c.owner.cookie, { autoAnalyzeWithAi: null }).expect(400);
    await patch(c.owner.cookie, { autoAnalyzeWithAi: true }).expect(200);
    // the limit alone neither switches it off nor changes who pays
    const saved = await patch(c.owner.cookie, { maxGroupsPerRun: 6 }).expect(
      200,
    );
    expect(saved.body.data).toEqual({
      autoAnalyzeWithAi: true,
      enabledBy: c.owner.userId,
      maxGroupsPerRun: 6,
    });
    const nothing = await patch(c.owner.cookie, {}).expect(200);
    expect(nothing.body.data).toEqual(saved.body.data);

    t.llm.fallback = () => ({
      json: REPLY,
      model: 'm',
      inputTokens: 1,
      outputTokens: 1,
    });
    const failures = [
      'alpha',
      'bravo',
      'charlie',
      'delta',
      'echo',
      'foxtrot',
      'golf',
      'hotel',
    ].map((w, i) => ({
      title: `Case ${i}`,
      status: 'failed' as const,
      errorMessage: `Error ${w} broke`,
      stackTrace: `at step${i} (tests/f${i}.spec.ts:1:1)`,
    }));
    const explained = async () =>
      (await clusters(c)).filter((x) => x.aiJobId).length;
    const finished = async (runId: string) => {
      const inbox = await t
        .http()
        .get(`/workspaces/${c.owner.workspaceId}/inbox`)
        .set('Cookie', c.owner.cookie)
        .expect(200);
      return (inbox.body.data.items as { title: string; href: string }[]).some(
        (i) =>
          i.title === 'Failures of a CI run were analyzed' &&
          i.href.includes(runId),
      );
    };
    const first = await ciRun(c, failures);
    await settle(() => finished(first));
    expect(await clusters(c)).toHaveLength(8);
    expect(await explained()).toBe(6);
    const second = await ciRun(c, failures);
    await settle(() => finished(second));
    expect(await explained()).toBe(8);
  });

  it('says how many clusters still wait for the AI, shows known issues and likely fixes', async () => {
    const c = await setup();
    const many = Array.from({ length: 7 }, (_, i) => ({
      title: `Case ${i}`,
      status: 'failed' as const,
      errorMessage: `Error ${['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf'][i]} broke`,
      stackTrace: `at step${i} (tests/f${i}.spec.ts:1:1)`,
    }));
    const runId = await ciRun(c, many);
    await settle(async () => (await clusters(c)).length === 7);
    t.llm.fallback = () => ({
      json: REPLY,
      model: 'm',
      inputTokens: 1,
      outputTokens: 1,
    });
    const first = await t
      .http()
      .post(`/projects/${c.projectId}/runs/${runId}/analyze-failures`)
      .set('Cookie', c.owner.cookie)
      .send({})
      .expect(200);
    expect(first.body.data).toMatchObject({
      clusteredCount: 7,
      analyzedCount: 5,
      pending: 2,
    });
    const second = await t
      .http()
      .post(`/projects/${c.projectId}/runs/${runId}/analyze-failures`)
      .set('Cookie', c.owner.cookie)
      .send({})
      .expect(200);
    expect(second.body.data).toMatchObject({ analyzedCount: 2, pending: 0 });

    // a bug reported from a cluster makes it a known issue
    const target = (await clusters(c)).find((x) => x.code === 'FA-1')!;
    await t
      .http()
      .post(`/projects/${c.projectId}/bugs`)
      .set('Cookie', c.member.cookie)
      .send({ clusterId: target.id })
      .expect(201);
    expect((await clusters(c)).find((x) => x.id === target.id)!.bugs).toEqual([
      expect.objectContaining({ code: 'BUG-1' }),
    ]);

    // its test passes in the next run: one run since it last failed
    await ciRun(c, [{ title: 'Case 0', status: 'passed' }]);
    await settle(
      async () =>
        (await clusters(c)).find((x) => x.id === target.id)!.passedSince === 1,
    );
  });
});
