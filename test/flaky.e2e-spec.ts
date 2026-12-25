import { sql } from 'drizzle-orm';
import { QuarantineRemindersService } from '../src/modules/failure-analysis/services/quarantine-reminders.service';
import {
  computeFlakyScore,
  passStreak,
  type RunOutcome,
} from '../src/modules/failure-analysis/flaky';
import { createTestApp } from './test-app';

jest.setTimeout(90_000);

const DAY = 86_400_000;
const ANSWER = {
  cause: 'missing_wait',
  confidence: 0.8,
  summary: 'The total is read before the request ends.',
  evidence: ['RUN-1 failed on chromium'],
  fixes: [
    {
      title: 'Wait for the total',
      detail: 'Use a web-first assertion.',
      code: "await expect(total).toHaveText('120');",
    },
  ],
};

type Result = {
  title?: string;
  status: 'passed' | 'failed' | 'flaky' | 'skipped';
  retries?: number;
  browser?: string;
  caseCode?: string;
  errorMessage?: string;
};

describe('Flaky score rules', () => {
  const runs = (s: string): RunOutcome[] =>
    [...s].map((c) => ({
      status: c === 'P' ? 'passed' : c === 'R' ? 'flaky' : 'failed',
      retries: 0,
    }));

  it('counts clean passes in a row, newest first', () => {
    expect(passStreak(runs(''))).toBe(0);
    expect(passStreak(runs('FPP'))).toBe(0);
    expect(passStreak(runs('PPF'))).toBe(2);
    expect(passStreak(runs('PRP'))).toBe(1);
    // passed, but only on a retry: not clean
    expect(passStreak([{ status: 'passed', retries: 1 }])).toBe(0);
  });

  it('is 0 from 10 clean passes in a row on, not at 9', () => {
    expect(computeFlakyScore(runs('P'.repeat(9) + 'FPF'))).toBeGreaterThan(0);
    expect(computeFlakyScore(runs('P'.repeat(10) + 'FPF'))).toBe(0);
    expect(
      computeFlakyScore(runs('P'.repeat(9) + 'R' + 'PPPP')),
    ).toBeGreaterThan(0);
    // always failing is broken, not flaky
    expect(computeFlakyScore(runs('FFFFF'))).toBe(0);
    expect(computeFlakyScore(runs('PFPF'))).toBe(0.7);
  });
});

describe('Flaky tests — quarantine, history, owner, AI, reminders', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.app.close();
  });
  beforeEach(async () => {
    await t.reset();
    t.llm.queue.length = 0;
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
    const cases: { id: string; code: string }[] = [];
    for (const title of ['Checkout total', 'Login works']) {
      const c = await t
        .http()
        .post(`/projects/${projectId}/test-cases`)
        .set('Cookie', owner.cookie)
        .send({ title })
        .expect(201);
      cases.push(c.body.data as { id: string; code: string });
    }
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
      a: cases[0],
      b: cases[1],
      token: tok.body.data.token as string,
    };
  }
  type Ctx = Awaited<ReturnType<typeof setup>>;

  async function ciRun(
    c: Ctx,
    results: Result[],
    status?: 'passed' | 'failed' | 'cancelled',
  ) {
    const auth = { Authorization: `Bearer ${c.token}` };
    const base = `/ingest/projects/${c.projectId}/runs`;
    const run = await t
      .http()
      .post(base)
      .set(auth)
      .send({ name: 'Nightly', branch: 'main', commitSha: 'abc123def456' })
      .expect(201);
    const runId = run.body.data.id as string;
    await t
      .http()
      .post(`${base}/${runId}/results`)
      .set(auth)
      .send({
        results: results.map((r) => ({ title: r.caseCode ?? 'loose', ...r })),
      })
      .expect(201);
    const done = await t
      .http()
      .patch(`${base}/${runId}/finish`)
      .set(auth)
      .send({ durationMs: 1000, status })
      .expect(200);
    return done.body.data as {
      id: string;
      status: string;
      total: number;
      passed: number;
      failed: number;
      flaky: number;
      quarantined: number;
    };
  }

  /** Many finished runs of one test, oldest first, written straight to the database. */
  let old = 9000;
  async function history(c: Ctx, caseId: string, outcome: string) {
    for (const ch of outcome) {
      // later calls are newer than earlier ones, and older than any run of a test
      const at = new Date(Date.now() - 6 * 3_600_000 + (old - 9000) * 60_000);
      await t.db
        .execute(sql`with r as (insert into test_runs (project_id, number, kind, name, status, environment, created_at)
        values (${c.projectId}, ${old++}, 'automated', 'Old', 'passed', 'staging', ${at.toISOString()}) returning id)
        insert into test_results (run_id, project_id, test_case_id, position, title, status)
        select id, ${c.projectId}, ${caseId}, 1, 'x', ${ch === 'P' ? 'passed' : 'failed'} from r`);
    }
    await recompute(c);
  }
  const recompute = (c: Ctx) =>
    t
      .http()
      .post(`/projects/${c.projectId}/flaky-tests/recompute`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
  const quarantine = (c: Ctx, caseId: string, quarantined = true) =>
    t
      .http()
      .post(`/projects/${c.projectId}/test-cases/${caseId}/quarantine`)
      .set('Cookie', c.owner.cookie)
      .send({ quarantined })
      .expect(200);
  const list = async (c: Ctx, query = '', cookie = c.owner.cookie) =>
    (
      await t
        .http()
        .get(`/projects/${c.projectId}/flaky-tests${query}`)
        .set('Cookie', cookie)
        .expect(200)
    ).body as {
      data: {
        id: string;
        code: string;
        passStreak: number;
        recent: string[];
      }[];
      meta: { total: number; counts: Record<string, number> };
    };
  const inbox = async (c: Ctx, cookie: string) =>
    (
      (
        await t
          .http()
          .get(`/workspaces/${c.owner.workspaceId}/inbox`)
          .set('Cookie', cookie)
          .expect(200)
      ).body.data.items as { title: string; body: string; href: string }[]
    ).map((i) => ({ title: i.title, body: i.body, href: i.href }));
  const failures = async (c: Ctx) =>
    (
      await t
        .http()
        .get(`/projects/${c.projectId}/failures`)
        .set('Cookie', c.owner.cookie)
        .expect(200)
    ).body.meta.total as number;

  it('a quarantined failure is kept, but does not fail the run, count, group or notify', async () => {
    const c = await setup();
    await quarantine(c, c.a.id);
    // Playwright itself says "failed"
    const run = await ciRun(
      c,
      [
        {
          caseCode: c.a.code,
          status: 'failed',
          errorMessage: 'Error: timeout',
        },
        { caseCode: c.b.code, status: 'passed' },
      ],
      'failed',
    );
    expect(run).toMatchObject({
      status: 'passed',
      total: 2,
      passed: 1,
      failed: 0,
      quarantined: 1,
    });
    await new Promise((r) => setTimeout(r, 400));
    expect(await failures(c)).toBe(0);
    expect((await inbox(c, c.member.cookie)).map((i) => i.title)).not.toContain(
      'CI run failed',
    );

    const results = async (query: string) =>
      (
        await t
          .http()
          .get(`/projects/${c.projectId}/runs/${run.id}/results${query}`)
          .set('Cookie', c.owner.cookie)
          .expect(200)
      ).body.data as {
        caseCode: string;
        status: string;
        quarantined: boolean;
      }[];
    expect(await results('?quarantined=true')).toMatchObject([
      { caseCode: c.a.code, status: 'failed', quarantined: true },
    ]);
    expect(await results('?status=failed&quarantined=false')).toEqual([]);
    expect(await results('')).toHaveLength(2);
    await t
      .http()
      .get(`/projects/${c.projectId}/runs/${run.id}/results?quarantined=maybe`)
      .set('Cookie', c.owner.cookie)
      .expect(400);

    // the pass rate leaves it out, on every page that shows one
    const quality = await t
      .http()
      .get(`/projects/${c.projectId}/quality`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(JSON.stringify(quality.body.data)).toContain('"passRate":100');
    expect(quality.body.data.topFailing ?? []).toEqual([]);

    // releasing it later does not rewrite the finished run
    await quarantine(c, c.a.id, false);
    const again = await t
      .http()
      .get(`/projects/${c.projectId}/runs/${run.id}`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(again.body.data).toMatchObject({ status: 'passed', quarantined: 1 });
    // and from now on it counts
    const next = await ciRun(
      c,
      [
        {
          caseCode: c.a.code,
          status: 'failed',
          errorMessage: 'Error: timeout',
        },
      ],
      'failed',
    );
    expect(next).toMatchObject({ status: 'failed', failed: 1, quarantined: 0 });
  });

  it('decides the run status only from what counts', async () => {
    const c = await setup();
    await quarantine(c, c.a.id);
    const failA = { caseCode: c.a.code, status: 'failed' as const };
    // another test failed too
    expect(
      await ciRun(
        c,
        [failA, { caseCode: c.b.code, status: 'failed' }],
        'failed',
      ),
    ).toMatchObject({ status: 'failed', failed: 1, quarantined: 1 });
    // nothing but quarantined tests, no status sent
    expect(await ciRun(c, [failA])).toMatchObject({ status: 'passed' });
    // a failure nobody can see in the results (global setup) stays a failure
    expect(
      await ciRun(c, [{ caseCode: c.b.code, status: 'passed' }], 'failed'),
    ).toMatchObject({ status: 'failed' });
    expect(
      await ciRun(c, [{ caseCode: c.a.code, status: 'passed' }], 'failed'),
    ).toMatchObject({ status: 'failed', quarantined: 1 });
    expect(await ciRun(c, [failA], 'cancelled')).toMatchObject({
      status: 'cancelled',
    });
    // skipped is skipped, quarantined or not
    expect(
      await ciRun(c, [{ caseCode: c.a.code, status: 'skipped' }]),
    ).toMatchObject({ quarantined: 0 });
  });

  it('manual runs are not affected by quarantine', async () => {
    const c = await setup();
    await quarantine(c, c.a.id);
    const run = await t
      .http()
      .post(`/projects/${c.projectId}/runs`)
      .set('Cookie', c.owner.cookie)
      .send({ name: 'By hand', environment: 'staging', caseIds: [c.a.id] })
      .expect(201);
    const base = `/projects/${c.projectId}/runs/${run.body.data.id}`;
    const rows = await t
      .http()
      .get(`${base}/results`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    await t
      .http()
      .patch(`${base}/results/${rows.body.data[0].id}`)
      .set('Cookie', c.owner.cookie)
      .send({ status: 'failed' })
      .expect(200);
    const done = await t
      .http()
      .post(`${base}/complete`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(done.body.data).toMatchObject({
      status: 'failed',
      failed: 1,
      quarantined: 0,
    });
  });

  it('a stable test leaves the list by itself; a quarantined one stays until it is released', async () => {
    const c = await setup();
    await history(c, c.a.id, 'PFPF' + 'P'.repeat(9));
    let l = await list(c);
    expect(l.data).toMatchObject([{ code: c.a.code, passStreak: 9 }]);
    expect(l.data[0].recent).toHaveLength(13);
    await t
      .http()
      .patch(`/projects/${c.projectId}/flaky-tests/${c.a.id}`)
      .set('Cookie', c.member.cookie)
      .send({ assigneeId: c.member.userId })
      .expect(200);

    // the 10th clean pass, through CI
    await ciRun(c, [{ caseCode: c.a.code, status: 'passed' }]);
    l = await list(c);
    expect(l.data).toEqual([]);
    expect(l.meta).toMatchObject({ total: 0, counts: { all: 0 } });
    // it starts afresh if it ever becomes flaky again
    const row = await t.db.execute(
      sql`select flaky_assignee_id from test_cases where id = ${c.a.id}`,
    );
    expect(row.rows[0].flaky_assignee_id).toBeNull();

    await quarantine(c, c.a.id);
    l = await list(c);
    expect(l.data).toMatchObject([
      { code: c.a.code, readyToRelease: true, passStreak: 10 },
    ]);
    expect(l.meta.counts).toEqual({
      all: 1,
      active: 0,
      quarantined: 1,
      ready: 1,
      mine: 0,
    });
    await quarantine(c, c.a.id, false);
    expect((await list(c)).data).toEqual([]);
  });

  it('failing on one browser only is not flaky: a run is one outcome', async () => {
    const c = await setup();
    for (let i = 0; i < 3; i++)
      await ciRun(c, [
        { caseCode: c.a.code, status: 'passed', browser: 'chromium' },
        { caseCode: c.a.code, status: 'failed', browser: 'firefox' },
      ]);
    expect((await list(c)).data).toEqual([]);
    await ciRun(c, [
      { caseCode: c.a.code, status: 'passed', browser: 'chromium' },
      { caseCode: c.a.code, status: 'passed', browser: 'firefox' },
    ]);
    expect((await list(c)).data).toMatchObject([
      {
        code: c.a.code,
        passStreak: 1,
        recent: ['passed', 'failed', 'failed', 'failed'],
      },
    ]);
  });

  it('filters by state and pages', async () => {
    const c = await setup();
    await history(c, c.a.id, 'PFPF');
    await history(c, c.b.id, 'PFFP');
    await quarantine(c, c.b.id);
    await t
      .http()
      .patch(`/projects/${c.projectId}/flaky-tests/${c.a.id}`)
      .set('Cookie', c.owner.cookie)
      .send({ assigneeId: c.member.userId })
      .expect(200);
    const codes = async (q: string, cookie?: string) =>
      (await list(c, q, cookie)).data.map((x) => x.code);
    expect(await codes('')).toEqual([c.a.code, c.b.code]);
    expect(await codes('?state=active')).toEqual([c.a.code]);
    expect(await codes('?state=quarantined')).toEqual([c.b.code]);
    expect(await codes('?state=ready')).toEqual([]);
    expect(await codes('?state=mine')).toEqual([]);
    expect(await codes('?state=mine', c.member.cookie)).toEqual([c.a.code]);
    expect(await codes('?page=2&pageSize=1')).toEqual([c.b.code]);
    expect((await list(c, '?page=2&pageSize=1')).meta.total).toBe(2);
    expect(await codes('?page=3&pageSize=1')).toEqual([]);
    await t
      .http()
      .get(`/projects/${c.projectId}/flaky-tests?state=other`)
      .set('Cookie', c.owner.cookie)
      .expect(400);
  });

  it('shows history, assigns a teammate and tells them once', async () => {
    const c = await setup();
    await ciRun(c, [{ caseCode: c.a.code, status: 'passed' }]);
    await ciRun(c, [
      {
        caseCode: c.a.code,
        status: 'failed',
        browser: 'firefox',
        errorMessage: 'Error: expected 120, got 100',
      },
    ]);
    const url = `/projects/${c.projectId}/flaky-tests/${c.a.id}`;
    const get = await t
      .http()
      .get(url)
      .set('Cookie', c.viewer.cookie)
      .expect(200);
    expect(get.body.data).toMatchObject({
      code: c.a.code,
      recent: ['failed', 'passed'],
      analysis: null,
      bugs: [],
      history: [
        {
          status: 'failed',
          browser: 'firefox',
          branch: 'main',
          error: 'Error: expected 120, got 100',
        },
        { status: 'passed', error: null },
      ],
    });

    const patch = (cookie: string, body: object) =>
      t.http().patch(url).set('Cookie', cookie).send(body);
    const outsider = await t.signUp('Out', 'out@veriqa.test');
    await patch(c.viewer.cookie, { assigneeId: null }).expect(403);
    await patch(outsider.cookie, { assigneeId: null }).expect(404);
    await patch(c.owner.cookie, {}).expect(400);
    await patch(c.owner.cookie, { assigneeId: 'x' }).expect(400);
    const stranger = await patch(c.owner.cookie, {
      assigneeId: outsider.userId,
    }).expect(404);
    expect(stranger.body.error.code).toBe('ASSIGNEE_NOT_FOUND');
    const set = await patch(c.owner.cookie, {
      assigneeId: c.member.userId,
    }).expect(200);
    expect(set.body.data.assignee).toMatchObject({ id: c.member.userId });
    await patch(c.owner.cookie, { assigneeId: c.member.userId }).expect(200);
    const told = (await inbox(c, c.member.cookie)).filter(
      (i) => i.title === 'A flaky test was assigned to you',
    );
    expect(told).toHaveLength(1);
    expect(told[0].href).toContain(`tab=flaky&case=${c.a.id}`);
    const off = await patch(c.owner.cookie, { assigneeId: null }).expect(200);
    expect(off.body.data.assignee).toBeNull();

    // a test of another project is not found here
    const other = await t
      .http()
      .post(`/workspaces/${c.owner.workspaceId}/projects`)
      .set('Cookie', c.owner.cookie)
      .send({ key: 'OTHER', name: 'Other' })
      .expect(201);
    await t
      .http()
      .get(`/projects/${other.body.data.id}/flaky-tests/${c.a.id}`)
      .set('Cookie', c.owner.cookie)
      .expect(404);
  });

  it('asks the AI why a test is flaky and keeps the answer', async () => {
    const c = await setup();
    const url = `/projects/${c.projectId}/flaky-tests/${c.a.id}/analyze`;
    const none = await t
      .http()
      .post(url)
      .set('Cookie', c.owner.cookie)
      .expect(409);
    expect(none.body.error.code).toBe('FLAKY_NO_HISTORY');
    await ciRun(c, [{ caseCode: c.a.code, status: 'passed' }]);
    await ciRun(c, [
      {
        caseCode: c.a.code,
        status: 'failed',
        errorMessage: 'Error: expected 120, got 100',
      },
    ]);
    await t.http().post(url).set('Cookie', c.viewer.cookie).expect(403);
    t.llm.queue.push({
      json: {
        ...ANSWER,
        evidence: Array(9).fill('fact'),
        fixes: [...ANSWER.fixes, { title: 'b', detail: 'c', code: null }],
      },
      model: 'x',
      inputTokens: 1,
      outputTokens: 1,
    });
    const res = await t
      .http()
      .post(url)
      .set('Cookie', c.member.cookie)
      .expect(200);
    expect(res.body.data.analysis).toMatchObject({
      cause: 'missing_wait',
      confidence: 0.8,
      at: expect.stringMatching(/Z$/) as string,
    });
    expect(res.body.data.analysis.evidence).toHaveLength(6);
    expect(res.body.data.analysis.fixes[1]).toEqual({
      title: 'b',
      detail: 'c',
    });
    const asked = t.llm.calls.at(-1)?.user ?? '';
    expect(asked).toContain('expected 120, got 100');
    expect(asked).toContain('abc123def456');
    expect((await list(c)).data[0]).toMatchObject({ analyzed: true });

    // a broken answer keeps the good one
    t.llm.queue.push({
      json: { cause: 'magic' },
      model: 'x',
      inputTokens: 1,
      outputTokens: 1,
    });
    const bad = await t.http().post(url).set('Cookie', c.owner.cookie);
    expect(bad.status).toBe(502);
    expect(bad.body.error.code).toBe('AI_FAILED');
    const kept = await t
      .http()
      .get(`/projects/${c.projectId}/flaky-tests/${c.a.id}`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(kept.body.data.analysis.cause).toBe('missing_wait');
  });

  it('reminds the person in charge once: stable again, or in quarantine for 14 days', async () => {
    const c = await setup();
    const reminders = t.app.get(QuarantineRemindersService);
    await history(c, c.a.id, 'PF');
    await quarantine(c, c.a.id);
    const titles = async (cookie: string) =>
      (await inbox(c, cookie)).filter(
        (i) =>
          i.title.includes('quarantine') || i.title.includes('quarantined'),
      );

    await reminders.runChecks(new Date(Date.now() + 13.9 * DAY));
    expect(await titles(c.owner.cookie)).toEqual([]);
    await reminders.runChecks(new Date(Date.now() + 14.1 * DAY));
    await reminders.runChecks(new Date(Date.now() + 15 * DAY));
    // nobody owns it: whoever quarantined it is told
    const told = await titles(c.owner.cookie);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({
      title: 'A test has been in quarantine for long',
    });
    expect(told[0].body).toContain('14 days');
    expect(await titles(c.member.cookie)).toEqual([]);

    // stable again: the owner of the test is told, not whoever quarantined it
    await t
      .http()
      .patch(`/projects/${c.projectId}/flaky-tests/${c.a.id}`)
      .set('Cookie', c.owner.cookie)
      .send({ assigneeId: c.member.userId })
      .expect(200);
    await history(c, c.b.id, 'P'.repeat(10));
    await t.db.execute(
      sql`update test_results set test_case_id = ${c.a.id} where test_case_id = ${c.b.id}`,
    );
    await reminders.runChecks();
    await reminders.runChecks();
    expect(await titles(c.member.cookie)).toMatchObject([
      { title: 'A quarantined test is stable again' },
    ]);
    expect(await titles(c.owner.cookie)).toHaveLength(1);
  });
});
