import { sql } from 'drizzle-orm';
import { createTestApp } from './test-app';

jest.setTimeout(120_000);

type Attention = {
  days: number;
  bugs: {
    open: number;
    bySeverity: Record<string, number>;
    latest: { code: string; title: string; severity: string }[];
  };
  myWork: {
    tests: { total: number; items: { title: string; status: string }[] };
    bugsToFix: number;
    bugsToVerify: number;
  };
  topFailing: {
    title: string;
    failures: number;
    executed: number;
    failRate: number;
  }[];
  coverage: {
    requirements: number;
    criteria: number;
    covered: number;
    percent: number | null;
  };
};

describe('Project Overview attention (e2e)', () => {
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

  it('lists open bugs, my tests and bugs, the most failing tests and requirement coverage', async () => {
    const owner = await t.signUp('Owner', 'owner@veriqa.test');
    const other = await t.signUp('Other', 'other@veriqa.test');
    const stranger = await t.signUp('Sam', 'sam@veriqa.test');
    await t.db.execute(
      sql`insert into workspace_members (workspace_id, user_id, role) values (${owner.workspaceId}, ${other.userId}, 'member')`,
    );
    const as = (u: { cookie: string }) => ({
      get: (url: string) => t.http().get(url).set('Cookie', u.cookie),
      post: (url: string, body: object = {}) =>
        t.http().post(url).set('Cookie', u.cookie).send(body),
      patch: (url: string, body: object = {}) =>
        t.http().patch(url).set('Cookie', u.cookie).send(body),
    });
    const o = as(owner);

    const pid = (
      await o
        .post(`/workspaces/${owner.workspaceId}/projects`, {
          key: 'PAY',
          name: 'Payments',
        })
        .expect(201)
    ).body.data.id as string;
    const url = `/projects/${pid}/attention`;

    // empty project: zeros, no coverage yet
    const empty = (await o.get(url).expect(200)).body.data as Attention;
    expect(empty.bugs).toEqual({
      open: 0,
      bySeverity: { critical: 0, high: 0, medium: 0, low: 0 },
      latest: [],
    });
    expect(empty.myWork).toEqual({
      tests: { total: 0, items: [] },
      bugsToFix: 0,
      bugsToVerify: 0,
    });
    expect(empty.topFailing).toEqual([]);
    expect(empty.coverage.percent).toBeNull();

    const caseIds: string[] = [];
    for (const title of ['Pay by card', 'Pay by QR', 'Refund']) {
      const res = await o
        .post(`/projects/${pid}/test-cases`, { title })
        .expect(201);
      caseIds.push(res.body.data.id as string);
    }
    const [card, qr, refund] = caseIds;

    type Result = { id: string; testCaseId: string };
    const runWith = async (ids: string[], marks: Record<string, string>) => {
      const run = (
        await o
          .post(`/projects/${pid}/runs`, {
            name: 'Run',
            environment: 'staging',
            caseIds: ids,
          })
          .expect(201)
      ).body.data as { id: string };
      const results = (
        await o.get(`/projects/${pid}/runs/${run.id}/results`).expect(200)
      ).body.data as Result[];
      for (const r of results)
        if (marks[r.testCaseId])
          await o
            .patch(`/projects/${pid}/runs/${run.id}/results/${r.id}`, {
              status: marks[r.testCaseId],
            })
            .expect(200);
      return { run, results };
    };

    // card fails twice, QR once (and passes once), refund never fails
    await runWith(caseIds, {
      [card]: 'failed',
      [qr]: 'failed',
      [refund]: 'passed',
    });
    await runWith([card, qr], { [card]: 'failed', [qr]: 'passed' });
    // an open run: card + QR waiting for the owner (QR to retest), refund for someone else
    const open = await runWith(caseIds, { [qr]: 'retest' });
    const id = (c: string) => open.results.find((r) => r.testCaseId === c)!.id;
    await o
      .post(`/projects/${pid}/runs/${open.run.id}/results/bulk`, {
        ids: [id(card), id(qr)],
        assigneeId: owner.userId,
      })
      .expect(200);
    await o
      .post(`/projects/${pid}/runs/${open.run.id}/results/bulk`, {
        ids: [id(refund)],
        assigneeId: other.userId,
      })
      .expect(200);

    // bugs: critical (owner fixes), high, low resolved (owner verifies), medium closed
    const bug = async (title: string, body: object) =>
      (await o.post(`/projects/${pid}/bugs`, { title, ...body }).expect(201))
        .body.data.id as string;
    await bug('Card declined', {
      severity: 'critical',
      assigneeId: owner.userId,
    });
    await bug('QR blurry', { severity: 'high' });
    const resolved = await bug('Typo', {
      severity: 'low',
      qaAssigneeId: owner.userId,
    });
    await o
      .patch(`/projects/${pid}/bugs/${resolved}`, { status: 'resolved' })
      .expect(200);
    const closed = await bug('Old', { severity: 'medium' });
    await o
      .patch(`/projects/${pid}/bugs/${closed}`, { status: 'closed' })
      .expect(200);

    // a requirement with 2 criteria, one linked to a live case
    await t
      .http()
      .post(`/projects/${pid}/requirements`)
      .set('Cookie', owner.cookie)
      .attach(
        'file',
        Buffer.from(
          '# Payments\n\nCustomers pay by card or by QR code. A failed payment shows a clear error.',
          'utf8',
        ),
        'pay.txt',
      )
      .expect(201);
    const [req] = (
      await t.db.execute<{ id: string }>(
        sql`select id from requirements where project_id = ${pid}`,
      )
    ).rows;
    await o
      .post(`/projects/${pid}/requirements/${req.id}/criteria`, {
        texts: ['Card payments succeed', 'QR payments succeed'],
      })
      .expect((r) => expect(r.status).toBeLessThan(300));
    await t.db.execute(
      sql`insert into criterion_test_cases (criterion_id, test_case_id)
          select id, ${card} from acceptance_criteria where requirement_id = ${req.id} and position = (
            select min(position) from acceptance_criteria where requirement_id = ${req.id})`,
    );

    const a = (await o.get(url).expect(200)).body.data as Attention;
    expect(a.days).toBe(30);
    expect(a.bugs.open).toBe(2);
    expect(a.bugs.bySeverity).toEqual({
      critical: 1,
      high: 1,
      medium: 0,
      low: 0,
    });
    expect(a.bugs.latest.map((b) => b.title)).toEqual([
      'QR blurry',
      'Card declined',
    ]);
    expect(a.myWork.tests.total).toBe(2);
    expect(a.myWork.tests.items.map((i) => i.title).sort()).toEqual([
      'Pay by QR',
      'Pay by card',
    ]);
    expect(a.myWork.bugsToFix).toBe(1);
    expect(a.myWork.bugsToVerify).toBe(1);
    expect(
      a.topFailing.map((f) => [f.title, f.failures, f.executed, f.failRate]),
    ).toEqual([
      ['Pay by card', 2, 2, 100],
      ['Pay by QR', 1, 2, 50],
    ]);
    expect(a.coverage).toEqual({
      requirements: 1,
      criteria: 2,
      covered: 1,
      percent: 50,
    });

    // the other member sees their own work only
    const b = (await as(other).get(url).expect(200)).body.data as Attention;
    expect(b.myWork.tests.total).toBe(1);
    expect(b.myWork.bugsToFix).toBe(0);

    // a deleted case leaves the failing list and the coverage
    await t
      .http()
      .delete(`/projects/${pid}/test-cases/${card}`)
      .set('Cookie', owner.cookie)
      .expect(204);
    const c = (await o.get(url).expect(200)).body.data as Attention;
    expect(c.topFailing.map((f) => f.title)).toEqual(['Pay by QR']);
    expect(c.coverage.covered).toBe(0);

    // outsiders cannot see the project
    await as(stranger).get(url).expect(404);
    await t.http().get(url).expect(401);
  });
});
