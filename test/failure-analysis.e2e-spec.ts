import { sql } from 'drizzle-orm';
import { computeFailureFingerprint } from '../src/modules/failure-analysis/services/failure-clustering.service';
import { computeFlakyScore } from '../src/modules/failure-analysis/flaky';
import { createTestApp } from './test-app';

type Ctx = Awaited<ReturnType<typeof createTestApp>>;

const ANALYSIS_JSON = {
  title: 'POST /api/v2/risk/step-up returns 500',
  classification: 'product_bug',
  confidence: 0.94,
  evidence: [
    {
      label: 'HTTP 500 from risk-service',
      detail: 'Server returned RISK_RULE_NOT_FOUND on step-up check.',
      source: 'trace',
    },
  ],
  hypotheses: [
    {
      title: 'Missing default risk rule in staging DB',
      detail: 'Risk service v4.2.0 requires rule_id=default to exist.',
      confidence: 0.92,
    },
  ],
  investigationSteps: [
    'Check risk-service logs for RISK_RULE_NOT_FOUND',
    'Verify seed data in staging risk_rules table',
  ],
  fixes: [
    {
      title: 'Fallback to default rule when rule_id is missing',
      detail: 'Return default risk rule instead of throwing 500.',
      code: 'const rule = await findRule(id) ?? DEFAULT_RULE;',
      target: 'risk-service/step-up.ts',
    },
  ],
};

describe('Phase 4 — Failure analysis, flaky detection & AI assistant', () => {
  let ctx: Ctx;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await ctx.reset();
  });

  async function seedProjectWithIngestedRun() {
    const owner = await ctx.signUp('Linh', 'linh@veriqa.test');
    const projRes = await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ name: 'Checkout', key: 'CHK' })
      .expect(201);
    const projectId = projRes.body.data.id as string;

    const c1 = await ctx
      .http()
      .post(`/projects/${projectId}/test-cases`)
      .set('Cookie', owner.cookie)
      .send({ title: 'High-value transfer step-up', priority: 'high' })
      .expect(201);
    const c2 = await ctx
      .http()
      .post(`/projects/${projectId}/test-cases`)
      .set('Cookie', owner.cookie)
      .send({ title: 'Card checkout step-up', priority: 'medium' })
      .expect(201);
    const case1Id = c1.body.data.id as string;
    const case2Id = c2.body.data.id as string;
    // numbers are random, so the codes are read back
    const code1 = c1.body.data.code as string;
    const code2 = c2.body.data.code as string;

    // Create an API token and ingest a CI run with two failures sharing the same root cause
    const tokRes = await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/api-tokens`)
      .set('Cookie', owner.cookie)
      .send({ name: 'CI', projectId, scopes: ['results:write'] })
      .expect(201);
    const token = tokRes.body.data.token as string;

    const runRes = await ctx
      .http()
      .post(`/ingest/projects/${projectId}/runs`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Nightly CI #1',
        environment: 'staging',
        branch: 'main',
      })
      .expect(201);
    const run1Id = runRes.body.data.id as string;

    await ctx
      .http()
      .post(`/ingest/projects/${projectId}/runs/${run1Id}/results`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        results: [
          {
            title: 'High-value transfer step-up',
            caseCode: code1,
            status: 'failed',
            errorMessage:
              'Error: HTTP 500 RISK_RULE_NOT_FOUND for request 12345678-1234-1234-1234-1234567890ab',
            stackTrace:
              'Error: HTTP 500\n    at stepUp (checkout.spec.ts:42:11)\n    at runTest (runner.ts:10:5)',
          },
          {
            title: 'Card checkout step-up',
            caseCode: code2,
            status: 'failed',
            errorMessage:
              'Error: HTTP 500 RISK_RULE_NOT_FOUND for request aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
            stackTrace:
              'Error: HTTP 500\n    at stepUp (checkout.spec.ts:42:11)\n    at runTest (runner.ts:10:5)',
          },
        ],
      })
      .expect(201);

    await ctx
      .http()
      .patch(`/ingest/projects/${projectId}/runs/${run1Id}/finish`)
      .set('Authorization', `Bearer ${token}`)
      .send({ durationMs: 4200 })
      .expect(200);

    return { owner, projectId, case1Id, case2Id, code1, code2, token, run1Id };
  }

  it('fingerprint normalizes volatile IDs/timestamps and flaky score computes transitions', () => {
    const fp1 = computeFailureFingerprint(
      'Error 500 at 2026-12-11T10:00:00Z id 12345678-1234-1234-1234-1234567890ab',
      'at fn (a.ts:10:2)',
    );
    const fp2 = computeFailureFingerprint(
      'Error 500 at 2026-12-11T11:05:12Z id aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      'at fn (a.ts:15:8)',
    );
    expect(fp1).toBe(fp2);

    expect(
      computeFlakyScore([
        { status: 'passed', retries: 0 },
        { status: 'passed', retries: 0 },
      ]),
    ).toBe(0);
    expect(
      computeFlakyScore([
        { status: 'passed', retries: 0 },
        { status: 'failed', retries: 0 },
        { status: 'passed', retries: 1 },
      ]),
    ).toBeGreaterThan(0.5);
  });

  it('clusters failures, runs AI analysis, updates status/classification/assignee, and re-analyzes', async () => {
    const { owner, projectId, run1Id } = await seedProjectWithIngestedRun();

    ctx.llm.queue.push({
      json: ANALYSIS_JSON,
      model: 'gemini-3-flash-preview',
      inputTokens: 400,
      outputTokens: 250,
    });

    const analyzeRes = await ctx
      .http()
      .post(`/projects/${projectId}/runs/${run1Id}/analyze-failures`)
      .set('Cookie', owner.cookie)
      .send({})
      .expect(200);

    expect(analyzeRes.body.data.clusteredCount).toBe(1);
    expect(analyzeRes.body.data.analyzedCount).toBe(1);
    const cluster = analyzeRes.body.data.clusters[0];
    expect(cluster.code).toBe('FA-1');
    expect(cluster.occurrences).toBe(2);
    expect(cluster.affectedTests).toBe(2);
    expect(cluster.classification).toBe('product_bug');
    expect(cluster.confidence).toBe(94);
    expect(cluster.evidence).toHaveLength(1);
    expect(cluster.hypotheses).toHaveLength(1);

    // List + filter
    const listRes = await ctx
      .http()
      .get(`/projects/${projectId}/failures?classification=product_bug&q=FA-1`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.meta.total).toBe(1);
    // each cluster names the runs it was seen in, and the list filters by run
    expect(listRes.body.data[0]).toMatchObject({
      runCount: 1,
      runs: [{ id: run1Id, number: expect.any(Number) as number }],
    });
    const byRun = await ctx
      .http()
      .get(`/projects/${projectId}/failures?runId=${run1Id}`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(byRun.body.meta.total).toBe(1);
    const otherRun = await ctx
      .http()
      .get(
        `/projects/${projectId}/failures?runId=00000000-0000-4000-8000-000000000000`,
      )
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(otherRun.body.meta.total).toBe(0);
    // counts for the filter tabs (status ignores the status filter, class ignores the class filter)
    const facets = await ctx
      .http()
      .get(`/projects/${projectId}/failures/facets?status=resolved`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(facets.body.data).toMatchObject({
      status: { open: 1, new: 1, investigating: 0, resolved: 0, all: 1 },
      classification: { all: 0, product_bug: 0 },
      runs: [{ id: run1Id, clusters: 1 }],
    });
    const count = async (query: string) =>
      (
        await ctx
          .http()
          .get(`/projects/${projectId}/failures?${query}`)
          .set('Cookie', owner.cookie)
          .expect(200)
      ).body.meta.total as number;
    expect(await count('status=open')).toBe(1);
    expect(await count('status=resolved')).toBe(0);
    expect(await count('classification=unclassified')).toBe(0);
    expect(await count('assignee=me')).toBe(0);
    expect(await count('sort=tests')).toBe(1);
    expect(await count('sort=occurrences&status=open')).toBe(1);
    await ctx
      .http()
      .get(`/projects/${projectId}/failures?sort=random`)
      .set('Cookie', owner.cookie)
      .expect(400);

    // the run says it was analyzed
    const runRes = await ctx
      .http()
      .get(`/projects/${projectId}/runs/${run1Id}`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(runRes.body.data.failureClusters).toBe(1);

    // Detail includes relatedRuns
    const detailRes = await ctx
      .http()
      .get(`/projects/${projectId}/failures/${cluster.id}`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(detailRes.body.data.relatedRuns).toHaveLength(1);

    // Update status, reclassify, assign
    const patchRes = await ctx
      .http()
      .patch(`/projects/${projectId}/failures/${cluster.id}`)
      .set('Cookie', owner.cookie)
      .send({
        status: 'resolved',
        classification: 'environment',
        assigneeId: owner.userId,
      })
      .expect(200);
    expect(patchRes.body.data.status).toBe('resolved');
    expect(patchRes.body.data.classification).toBe('environment');
    expect(patchRes.body.data.classifiedBy).toBe('user');
    expect(patchRes.body.data.assignee.id).toBe(owner.userId);
    expect(patchRes.body.data.resolvedAt).toBeTruthy();

    // Non-member assignee -> 404 ASSIGNEE_NOT_FOUND
    const outsider = await ctx.signUp('Outsider', 'out@veriqa.test');
    const badAssign = await ctx
      .http()
      .patch(`/projects/${projectId}/failures/${cluster.id}`)
      .set('Cookie', owner.cookie)
      .send({ assigneeId: outsider.userId })
      .expect(404);
    expect(badAssign.body.error.code).toBe('ASSIGNEE_NOT_FOUND');

    // ticked steps are kept; a person confirming the class is recorded as theirs
    const url = `/projects/${projectId}/failures/${cluster.id}`;
    const patch = (body: object) =>
      ctx.http().patch(url).set('Cookie', owner.cookie).send(body);
    // null takes the assignee off again and leaves the rest alone
    const freed = await patch({ assigneeId: null }).expect(200);
    expect(freed.body.data).toMatchObject({
      assignee: null,
      status: 'resolved',
      classification: 'environment',
    });
    const ticked = await patch({ investigationDone: [0] }).expect(200);
    expect(ticked.body.data.investigationDone).toEqual([0]);
    await patch({ investigationDone: [0, 0] }).expect(400);
    await patch({ investigationDone: [-1] }).expect(400);
    await patch({ investigationDone: ['1'] }).expect(400);
    const confirmed = await patch({ classification: 'product_bug' }).expect(
      200,
    );
    expect(confirmed.body.data.classifiedBy).toBe('user');
    const read = await ctx
      .http()
      .get(url)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(read.body.data.investigationDone).toEqual([0]);

    // Re-analyze single cluster
    ctx.llm.queue.push({
      json: { ...ANALYSIS_JSON, confidence: 0.98 },
      model: 'gemini-3-flash-preview',
      inputTokens: 300,
      outputTokens: 200,
    });
    const reRes = await ctx
      .http()
      .post(`/projects/${projectId}/failures/${cluster.id}/analyze`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(reRes.body.data.confidence).toBe(98);

    // new analysis, new steps: nothing is ticked any more
    expect(reRes.body.data.investigationDone).toEqual([]);

    // IDOR: outsider cannot read project failures
    await ctx
      .http()
      .get(`/projects/${projectId}/failures`)
      .set('Cookie', outsider.cookie)
      .expect(404);
  });

  it('recomputes flaky scores from history and toggles quarantine', async () => {
    const { owner, projectId, case1Id, code1, token } =
      await seedProjectWithIngestedRun();

    // Second run where CHK-1 passes (creates failed -> passed transition = flaky)
    const run2Res = await ctx
      .http()
      .post(`/ingest/projects/${projectId}/runs`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Nightly CI #2', environment: 'staging' })
      .expect(201);
    const run2Id = run2Res.body.data.id as string;

    await ctx
      .http()
      .post(`/ingest/projects/${projectId}/runs/${run2Id}/results`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        results: [
          {
            title: 'High-value transfer step-up',
            caseCode: code1,
            status: 'passed',
            retries: 1,
          },
        ],
      })
      .expect(201);

    await ctx
      .http()
      .patch(`/ingest/projects/${projectId}/runs/${run2Id}/finish`)
      .set('Authorization', `Bearer ${token}`)
      .send({ durationMs: 1200 })
      .expect(200);

    await ctx
      .http()
      .post(`/projects/${projectId}/flaky-tests/recompute`)
      .set('Cookie', owner.cookie)
      .expect(200);

    const flakyList = await ctx
      .http()
      .get(`/projects/${projectId}/flaky-tests`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(flakyList.body.data.length).toBeGreaterThanOrEqual(1);
    expect(flakyList.body.data[0].code).toBe(code1);
    expect(flakyList.body.data[0].flakyScore).toBeGreaterThan(0);

    // Quarantine and unquarantine
    const qRes = await ctx
      .http()
      .post(`/projects/${projectId}/test-cases/${case1Id}/quarantine`)
      .set('Cookie', owner.cookie)
      .send({ quarantined: true })
      .expect(200);
    expect(qRes.body.data.quarantinedAt).toBeTruthy();

    const uqRes = await ctx
      .http()
      .post(`/projects/${projectId}/test-cases/${case1Id}/quarantine`)
      .set('Cookie', owner.cookie)
      .send({ quarantined: false })
      .expect(200);
    expect(uqRes.body.data.quarantinedAt).toBeNull();
  });

  it('persists AI assistant conversations and answers from live workspace context', async () => {
    const { owner } = await seedProjectWithIngestedRun();

    ctx.llm.queue.push({
      json: {
        answer: 'Nightly CI #1 failed on **CHK-1** and **CHK-2**.',
        followUps: ['Which tests are flaky?'],
      },
      model: 'gemini-3-flash-preview',
      inputTokens: 250,
      outputTokens: 60,
    });

    const chat1 = await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/assistant/chat`)
      .set('Cookie', owner.cookie)
      .send({
        message: 'Why did the latest run fail?',
        pathname: '/executions',
      })
      .expect(200);

    const convId = chat1.body.data.conversationId as string;
    expect(chat1.body.data.assistantMessage.content).toContain('Nightly CI #1');
    expect(chat1.body.data.followUps).toEqual(['Which tests are flaky?']);

    // Verify real workspace context was passed to the LLM
    const sentPrompt = ctx.llm.calls.at(-1)?.user ?? '';
    expect(sentPrompt).toContain('Nightly CI #1');
    // how many test cases there are, per project
    expect(sentPrompt).toMatch(/"testCases":\s*2/);

    // feedback on my own answer is kept, and nobody else can set it
    const answerId = chat1.body.data.assistantMessage.id as string;
    const rate = (cookie: string, id: string, rating: unknown) =>
      ctx
        .http()
        .put(
          `/workspaces/${owner.workspaceId}/assistant/messages/${id}/feedback`,
        )
        .set('Cookie', cookie)
        .send({ rating });
    await rate(owner.cookie, answerId, 'up').expect(200);
    await rate(owner.cookie, answerId, 'meh').expect(400);
    await rate(
      owner.cookie,
      chat1.body.data.userMessage.id as string,
      'up',
    ).expect(404);
    const mate = await ctx.signUp('Mate', 'mate@veriqa.test');
    await ctx.db.execute(
      sql`insert into workspace_members (workspace_id, user_id, role) values (${owner.workspaceId}, ${mate.userId}, 'member')`,
    );
    await rate(mate.cookie, answerId, 'down').expect(404);
    const rated = await ctx
      .http()
      .get(`/workspaces/${owner.workspaceId}/assistant/conversations/${convId}`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(JSON.stringify(rated.body.data.messages)).toContain('"feedback":1');
    await rate(owner.cookie, answerId, null).expect(200);

    // List & get conversation
    const convs = await ctx
      .http()
      .get(`/workspaces/${owner.workspaceId}/assistant/conversations`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(convs.body.data).toHaveLength(1);

    const convDetail = await ctx
      .http()
      .get(`/workspaces/${owner.workspaceId}/assistant/conversations/${convId}`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(convDetail.body.data.messages).toHaveLength(2);

    // Delete: a member cannot delete someone else's conversation (404), the owner can
    await ctx
      .http()
      .delete(
        `/workspaces/${owner.workspaceId}/assistant/conversations/${convId}`,
      )
      .set('Cookie', mate.cookie)
      .expect(404);
    await ctx
      .http()
      .delete(
        `/workspaces/${owner.workspaceId}/assistant/conversations/${convId}`,
      )
      .set('Cookie', owner.cookie)
      .expect(200);
    const left = await ctx
      .http()
      .get(`/workspaces/${owner.workspaceId}/assistant/conversations`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(left.body.data).toHaveLength(0);
    await ctx
      .http()
      .get(`/workspaces/${owner.workspaceId}/assistant/conversations/${convId}`)
      .set('Cookie', owner.cookie)
      .expect(404);
    // its messages are removed with it
    const orphans = await ctx.db.execute(
      sql`select count(*)::int as n from assistant_messages where conversation_id = ${convId}`,
    );
    expect(orphans.rows[0]).toEqual({ n: 0 });

    // Unauthenticated -> 401
    await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/assistant/chat`)
      .send({ message: 'hi' })
      .expect(401);
  });
});
