import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import ExcelJS from 'exceljs';
import { formatInZone } from '../src/modules/executions/services/report.service';
import { statusFromSteps } from '../src/modules/executions/services/results.service';
import { CapturingMailer, createTestApp, type ErrorBody } from './test-app';

type Ctx = Awaited<ReturnType<typeof createTestApp>>;
type User = { cookie: string; userId: string; workspaceId: string };
type Run = {
  id: string;
  number: number;
  kind: string;
  name: string;
  status: string;
  environment: string;
  build: string | null;
  rerunOfId: string | null;
  createdBy: { id: string } | null;
  total: number;
  passed: number;
  failed: number;
  blocked: number;
  skipped: number;
  retest: number;
  untested: number;
  progress: number;
  finishedAt: string | null;
  durationMs: number | null;
};
type Step = {
  id: string;
  position: number;
  action: string;
  expected: string;
  status: string;
  actual: string;
};
type Result = {
  id: string;
  testCaseId: string | null;
  position: number;
  caseCode: string;
  title: string;
  suiteName: string | null;
  status: string;
  assignee: { id: string | null } | null;
  executedBy: { id: string | null } | null;
  executedAt: string | null;
  stepCount: number;
  commentCount: number;
  attachmentCount: number;
  steps?: Step[];
  preconditions?: string;
  actualResult?: string;
  attachments?: {
    id: string;
    name: string;
    kind: string;
    stepId: string | null;
    size: number;
  }[];
  comments?: { id: string; body: string; author: { id: string } }[];
};

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

describe('statusFromSteps', () => {
  it.each([
    [[], null],
    [['not_run', 'not_run'], null],
    [['passed', 'not_run'], null],
    [['passed', 'passed'], 'passed'],
    [['passed', 'skipped'], 'passed'],
    [['skipped', 'skipped'], 'skipped'],
    [['passed', 'failed', 'not_run'], 'failed'],
    [['blocked', 'failed'], 'failed'],
    [['blocked', 'not_run'], 'blocked'],
    [['retest', 'passed'], 'retest'],
  ] as const)('%j → %s', (steps, expected) => {
    expect(statusFromSteps([...steps])).toBe(expected);
  });
});

describe('formatInZone', () => {
  it('formats in the given IANA zone, UTC when unknown', () => {
    expect(formatInZone('2026-11-28T17:05:00.000Z', 'Asia/Ho_Chi_Minh')).toBe(
      '2026-11-29 00:05',
    );
    expect(formatInZone('2026-11-28T17:05:00.000Z', 'Mars/Base')).toBe(
      '2026-11-28 17:05',
    );
    expect(formatInZone(null, 'UTC')).toBe('');
  });
});

describe('Test runs — manual execution, evidence, comments (e2e)', () => {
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

  const as = (u: User) => ({
    get: (url: string) => http().get(url).set('Cookie', u.cookie),
    post: (url: string, body?: object) =>
      http().post(url).set('Cookie', u.cookie).send(body),
    patch: (url: string, body: object) =>
      http().patch(url).set('Cookie', u.cookie).send(body),
    del: (url: string) => http().delete(url).set('Cookie', u.cookie),
    upload: (url: string, name: string, data: Buffer, stepId?: string) => {
      const req = http()
        .post(url)
        .set('Cookie', u.cookie)
        .attach('file', data, name);
      return stepId ? req.field('stepId', stepId) : req;
    },
  });

  /** Owner + project PAY with suite "Checkout" (2 cases with steps, a sub-suite case, a deprecated case) and one loose case. */
  async function setup() {
    const owner = await signUp('Linh', 'linh@aurora.dev');
    const o = as(owner);
    const pid = (
      (
        await o
          .post(`/workspaces/${owner.workspaceId}/projects`, {
            key: 'PAY',
            name: 'Payments',
          })
          .expect(201)
      ).body.data as { id: string }
    ).id;
    const suite = (
      await o.post(`/projects/${pid}/suites`, { name: 'Checkout' }).expect(201)
    ).body.data as { id: string };
    const sub = (
      await o
        .post(`/projects/${pid}/suites`, {
          name: 'Vouchers',
          parentId: suite.id,
        })
        .expect(201)
    ).body.data as { id: string };
    const mk = async (title: string, extra: object = {}) =>
      (
        (
          await o
            .post(`/projects/${pid}/test-cases`, { title, ...extra })
            .expect(201)
        ).body.data as { id: string }
      ).id;
    const steps = [
      { action: 'Open cart', expected: 'Cart shows 2 items' },
      {
        action: 'Pay by QR',
        data: 'amount = 65000',
        expected: 'Receipt shown',
      },
    ];
    const c1 = await mk('Pay with QR', {
      suiteId: suite.id,
      steps,
      preconditions: 'Signed in',
    });
    const c2 = await mk('Pay with card', { suiteId: suite.id, steps });
    const c3 = await mk('Apply voucher', {
      suiteId: sub.id,
      format: 'markdown',
      body: '1. Enter code',
    });
    await mk('Old flow', { suiteId: suite.id, status: 'deprecated' });
    const loose = await mk('Refund');
    return { owner, o, pid, suite: suite.id, c1, c2, c3, loose };
  }

  const createRun = async (
    u: ReturnType<typeof as>,
    pid: string,
    body: object = {},
  ) =>
    (
      await u
        .post(`/projects/${pid}/runs`, {
          name: 'Regression 2.3',
          environment: 'staging',
          ...body,
        })
        .expect(201)
    ).body.data as Run;

  const results = async (
    u: ReturnType<typeof as>,
    pid: string,
    runId: string,
    query = '',
  ) =>
    (await u.get(`/projects/${pid}/runs/${runId}/results${query}`).expect(200))
      .body.data as Result[];

  it('creates a manual run from suites (with sub-suites) + cases, skipping deprecated and deleted cases', async () => {
    const { o, pid, suite, loose, c2 } = await setup();
    await o.del(`/projects/${pid}/test-cases/${c2}`).expect(204);

    const run = await createRun(o, pid, {
      suiteIds: [suite],
      caseIds: [loose],
      build: '2.3.0-rc1',
    });
    expect(run).toMatchObject({
      number: 1,
      kind: 'manual',
      status: 'running',
      environment: 'staging',
      build: '2.3.0-rc1',
      total: 3,
      untested: 3,
      progress: 0,
    });

    const items = await results(o, pid, run.id);
    expect(items.map((r) => r.title)).toEqual([
      'Pay with QR',
      'Apply voucher',
      'Refund',
    ]);
    expect(items.map((r) => r.position)).toEqual([1, 2, 3]);
    expect(items[0]).toMatchObject({
      caseCode: expect.stringMatching(/^PAY\d{6}$/),
      suiteName: 'Checkout',
      status: 'not_run',
      stepCount: 2,
    });
    expect(items[1].stepCount).toBe(0); // markdown case: body only

    const detail = (
      await o
        .get(`/projects/${pid}/runs/${run.id}/results/${items[0].id}`)
        .expect(200)
    ).body.data as Result;
    expect(detail.preconditions).toBe('Signed in');
    expect(detail.steps!.map((s) => [s.position, s.action, s.status])).toEqual([
      [1, 'Open cart', 'not_run'],
      [2, 'Pay by QR', 'not_run'],
    ]);

    // second run gets the next number; "all" takes every live, non-deprecated case
    const all = await createRun(o, pid, { all: true });
    expect(all).toMatchObject({ number: 2, total: 3 });
  });

  it('validates the run: no cases, unknown/foreign ids, assignee, roles, membership', async () => {
    const { owner, o, pid } = await setup();
    const err = async (res: Promise<{ body: unknown }>) =>
      ((await res).body as ErrorBody).error.code;

    expect(
      await err(
        o
          .post(`/projects/${pid}/runs`, {
            name: 'X run',
            environment: 'staging',
          })
          .expect(400),
      ),
    ).toBe('RUN_HAS_NO_CASES');
    expect(
      await err(
        o
          .post(`/projects/${pid}/runs`, {
            name: 'X run',
            environment: 'staging',
            caseIds: ['00000000-0000-7000-8000-000000000000'],
          })
          .expect(400),
      ),
    ).toBe('RUN_HAS_NO_CASES');
    const bad = await o
      .post(`/projects/${pid}/runs`, {
        name: 'X',
        environment: 'mars',
        all: true,
      })
      .expect(400);
    expect(Object.keys((bad.body as ErrorBody).error.details!)).toEqual(
      expect.arrayContaining(['name', 'environment']),
    );

    const stranger = await signUp('Eve', 'eve@evil.dev');
    expect(
      await err(
        o
          .post(`/projects/${pid}/runs`, {
            name: 'X run',
            environment: 'uat',
            all: true,
            assigneeId: stranger.userId,
          })
          .expect(400),
      ),
    ).toBe('ASSIGNEE_NOT_MEMBER');
    // non-member: 404, never 403
    await as(stranger).get(`/projects/${pid}/runs`).expect(404);

    const viewer = await addMember(owner, 'Vy', 'vy@aurora.dev', 'viewer');
    await as(viewer)
      .post(`/projects/${pid}/runs`, {
        name: 'X run',
        environment: 'uat',
        all: true,
      })
      .expect(403);
    await as(viewer).get(`/projects/${pid}/runs`).expect(200);
  });

  it('marks steps → derives the case status; the tester can override; totals, progress and the case last result follow', async () => {
    const { o, owner, pid, suite, c1 } = await setup();
    const run = await createRun(o, pid, { suiteIds: [suite] });
    const [qr] = await results(o, pid, run.id);
    const base = `/projects/${pid}/runs/${run.id}/results/${qr.id}`;
    const detail = (await o.get(base).expect(200)).body.data as Result;
    const [s1, s2] = detail.steps!;

    // one step passed, one untested → case stays untested
    let r = (
      await o.patch(`${base}/steps/${s1.id}`, { status: 'passed' }).expect(200)
    ).body.data as Result;
    expect(r.status).toBe('not_run');
    // a failed step fails the case and records who/when
    r = (
      await o
        .patch(`${base}/steps/${s2.id}`, {
          status: 'failed',
          actual: 'Spinner forever',
        })
        .expect(200)
    ).body.data as Result;
    expect(r).toMatchObject({
      status: 'failed',
      executedBy: { id: owner.userId },
    });
    expect(r.executedAt).toEqual(expect.any(String));
    expect(r.steps![1]).toMatchObject({
      status: 'failed',
      actual: 'Spinner forever',
    });

    let runNow = (await o.get(`/projects/${pid}/runs/${run.id}`).expect(200))
      .body.data as Run;
    expect(runNow).toMatchObject({
      total: 3,
      failed: 1,
      untested: 2,
      progress: 33,
    });
    let tc = (await o.get(`/projects/${pid}/test-cases/${c1}`).expect(200)).body
      .data as { lastResult: string };
    expect(tc.lastResult).toBe('failed');

    // all steps passed → passed
    r = (
      await o.patch(`${base}/steps/${s2.id}`, { status: 'passed' }).expect(200)
    ).body.data as Result;
    expect(r.status).toBe('passed');
    // tester overrides on the case
    r = (
      await o
        .patch(base, {
          status: 'blocked',
          actualResult: 'Env down',
          durationMs: 90000,
        })
        .expect(200)
    ).body.data as Result;
    expect(r).toMatchObject({ status: 'blocked', actualResult: 'Env down' });
    // back to Untested clears executor
    r = (await o.patch(base, { status: 'not_run' }).expect(200)).body
      .data as Result;
    expect(r).toMatchObject({ status: 'not_run', executedAt: null });
    tc = (await o.get(`/projects/${pid}/test-cases/${c1}`).expect(200)).body
      .data as { lastResult: string };
    expect(tc.lastResult).toBe('not_run');

    runNow = (await o.get(`/projects/${pid}/runs/${run.id}`).expect(200)).body
      .data as Run;
    expect(runNow).toMatchObject({ untested: 3, progress: 0 });

    // unknown / foreign step and result ids
    await o
      .patch(`${base}/steps/00000000-0000-7000-8000-000000000000`, {
        status: 'passed',
      })
      .expect(404);
    await o.patch(`${base}/steps/not-a-uuid`, { status: 'passed' }).expect(404);
    await o
      .patch(`/projects/${pid}/runs/${run.id}/results/not-a-uuid`, {
        status: 'passed',
      })
      .expect(404);
    const bad = await o.patch(base, { status: 'flaky' }).expect(400);
    expect((bad.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
  });

  it('bulk-updates status / assignee and filters results', async () => {
    const { owner, o, pid } = await setup();
    const bao = await addMember(owner, 'Bao', 'bao@aurora.dev', 'member');
    const run = await createRun(o, pid, { all: true });
    const items = await results(o, pid, run.id);

    const res = await o
      .post(`/projects/${pid}/runs/${run.id}/results/bulk`, {
        ids: [items[0].id, items[1].id, '00000000-0000-7000-8000-000000000000'],
        status: 'skipped',
        assigneeId: bao.userId,
      })
      .expect(200);
    expect(res.body.data).toEqual({ updated: 2 });

    expect((await results(o, pid, run.id, '?status=skipped')).length).toBe(2);
    expect((await results(as(bao), pid, run.id, '?assignee=me')).length).toBe(
      2,
    );
    expect(
      (await results(o, pid, run.id, '?assignee=none')).map((r) => r.title),
    ).toEqual([items[2].title, items[3].title]);
    expect(
      (await results(o, pid, run.id, `?q=${items[1].caseCode}`)).map(
        (r) => r.id,
      ),
    ).toEqual([items[1].id]);
    await o
      .get(`/projects/${pid}/runs/${run.id}/results?assignee=bob`)
      .expect(400);
  });

  it('completes (failed when a test is blocked), locks results, reopens and reruns failed/blocked tests', async () => {
    const { o, pid } = await setup();
    const run = await createRun(o, pid, { all: true });
    const [a, b, c] = await results(o, pid, run.id);
    const url = (id: string) => `/projects/${pid}/runs/${run.id}/results/${id}`;
    await o.patch(url(a.id), { status: 'passed' }).expect(200);
    await o.patch(url(b.id), { status: 'blocked' }).expect(200);

    const done = (
      await o.post(`/projects/${pid}/runs/${run.id}/complete`).expect(200)
    ).body.data as Run;
    expect(done).toMatchObject({
      status: 'failed',
      passed: 1,
      blocked: 1,
      untested: 2,
    });
    expect(done.finishedAt).toEqual(expect.any(String));
    expect(done.durationMs).toBeGreaterThanOrEqual(0);

    const closed = await o.patch(url(c.id), { status: 'passed' }).expect(409);
    expect((closed.body as ErrorBody).error.code).toBe('RUN_CLOSED');
    await o.post(`/projects/${pid}/runs/${run.id}/complete`).expect(409);
    // comments still allowed on a completed run
    await o
      .post(`${url(b.id)}/comments`, { body: 'Blocked by BUG-12' })
      .expect(201);

    const reopened = (
      await o.post(`/projects/${pid}/runs/${run.id}/reopen`).expect(200)
    ).body.data as Run;
    expect(reopened).toMatchObject({ status: 'running', finishedAt: null });
    await o.post(`/projects/${pid}/runs/${run.id}/reopen`).expect(409);
    await o.patch(url(c.id), { status: 'failed' }).expect(200);

    const rerun = (
      await o.post(`/projects/${pid}/runs/${run.id}/rerun`, {}).expect(201)
    ).body.data as Run;
    expect(rerun).toMatchObject({
      number: 2,
      name: 'Regression 2.3 (rerun)',
      rerunOfId: run.id,
      total: 2,
      untested: 2,
    });
    const copied = await results(o, pid, rerun.id);
    expect(copied.map((r) => r.title)).toEqual([b.title, c.title]);
    expect(
      copied.every((r) => r.status === 'not_run' && r.commentCount === 0),
    ).toBe(true);
    expect(copied[1].stepCount).toBe(c.stepCount);

    const none = await o
      .post(`/projects/${pid}/runs/${rerun.id}/rerun`, { statuses: ['passed'] })
      .expect(400);
    expect((none.body as ErrorBody).error.code).toBe('NOTHING_TO_RERUN');

    // all passed → completes as passed
    const only = await createRun(o, pid, { caseIds: [a.testCaseId!] });
    const [x] = await results(o, pid, only.id);
    await o
      .patch(`/projects/${pid}/runs/${only.id}/results/${x.id}`, {
        status: 'passed',
      })
      .expect(200);
    expect(
      (
        (await o.post(`/projects/${pid}/runs/${only.id}/complete`).expect(200))
          .body.data as Run
      ).status,
    ).toBe('passed');
  });

  it('logs who did what on a run, with old → new values (complete, reopen, results, steps)', async () => {
    const { o, pid } = await setup();
    const run = await createRun(o, pid, { all: true });
    const [a, b] = await results(o, pid, run.id);
    const url = (id: string) => `/projects/${pid}/runs/${run.id}/results/${id}`;
    await o.patch(url(a.id), { status: 'passed' }).expect(200);
    await o
      .patch(url(a.id), { status: 'failed', actualResult: 'Boom' })
      .expect(200);
    await o.patch(url(b.id), { status: 'failed' }).expect(200);
    await o.post(`/projects/${pid}/runs/${run.id}/complete`).expect(200);
    await o.post(`/projects/${pid}/runs/${run.id}/reopen`).expect(200);
    await o
      .patch(`/projects/${pid}/runs/${run.id}`, { name: 'Renamed' })
      .expect(200);

    type Entry = {
      action: string;
      actor: { id: string } | null;
      target: string | null;
      changes: { field: string; from: string | null; to: string | null }[];
    };
    const feed = (
      await o.get(`/projects/${pid}/runs/${run.id}/activity`).expect(200)
    ).body.data as Entry[];
    const actions = feed.map((e) => e.action);
    // newest first
    expect(actions.slice(0, 3)).toEqual([
      'run.updated',
      'run.reopened',
      'run.completed',
    ]);
    expect(actions).toContain('run.created');
    expect(feed.every((e) => e.actor?.id)).toBe(true);
    const renamed = feed[0].changes[0];
    expect(renamed).toMatchObject({ field: 'Name', to: 'Renamed' });
    const reopened = feed[1].changes[0];
    expect(reopened).toMatchObject({ from: 'failed', to: 'running' });
    const second = feed.find(
      (e) =>
        e.action === 'result.updated' &&
        e.changes.some((c) => c.to === 'Failed' && c.from === 'Passed'),
    );
    expect(second?.target).toContain(a.title);
    expect(second?.changes.map((c) => c.field)).toEqual([
      'Status',
      'Actual result',
    ]);
    // comments and files are logged too
    const cm = (
      await o.post(`${url(a.id)}/comments`, { body: 'First' }).expect(201)
    ).body.data as { id: string };
    await o
      .patch(`${url(a.id)}/comments/${cm.id}`, { body: 'Second' })
      .expect(200);
    await o.del(`${url(a.id)}/comments/${cm.id}`).expect(204);
    const more = (
      await o.get(`/projects/${pid}/runs/${run.id}/activity`).expect(200)
    ).body.data as Entry[];
    expect(more.slice(0, 3).map((e) => e.action)).toEqual([
      'comment.deleted',
      'comment.edited',
      'comment.added',
    ]);
    expect(more[1].changes[0]).toMatchObject({ from: 'First', to: 'Second' });
    await o.patch(url(a.id), { status: 'failed' }).expect(200);
    expect(
      (await o.get(`/projects/${pid}/runs/${run.id}/activity`).expect(200)).body
        .data,
    ).toHaveLength(more.length);
  });

  it('keeps the case snapshot when the case is edited later; shows the case history across runs', async () => {
    const { o, pid, c1 } = await setup();
    const run = await createRun(o, pid, { caseIds: [c1] });
    await o
      .patch(`/projects/${pid}/test-cases/${c1}`, {
        title: 'Pay with QR v2',
        steps: [{ action: 'New step' }],
      })
      .expect(200);
    const [r] = await results(o, pid, run.id);
    expect(r.title).toBe('Pay with QR');
    expect(r.stepCount).toBe(2);

    await o
      .patch(`/projects/${pid}/runs/${run.id}/results/${r.id}`, {
        status: 'failed',
        actualResult: 'Crash',
      })
      .expect(200);
    const second = await createRun(o, pid, {
      caseIds: [c1],
      environment: 'uat',
    });
    const history = (
      await o.get(`/projects/${pid}/test-cases/${c1}/runs`).expect(200)
    ).body.data as {
      status: string;
      actualResult: string;
      run: { id: string; number: number; environment: string };
    }[];
    expect(history.map((h) => [h.run.number, h.status])).toEqual([
      [second.number, 'not_run'],
      [run.number, 'failed'],
    ]);
    expect(history[1].actualResult).toBe('Crash');
  });

  it('uploads, serves and deletes evidence; rejects bad files; enforces who may delete', async () => {
    const { owner, o, pid } = await setup();
    const bao = await addMember(owner, 'Bao', 'bao@aurora.dev', 'member');
    const sarah = await addMember(owner, 'Sarah', 'sarah@aurora.dev', 'admin');
    const run = await createRun(o, pid, { all: true });
    const [r] = await results(o, pid, run.id);
    const base = `/projects/${pid}/runs/${run.id}/results/${r.id}`;
    const step = ((await o.get(base).expect(200)).body.data as Result)
      .steps![1];

    const up = await as(bao)
      .upload(`${base}/attachments`, 'màn hình lỗi.png', PNG, step.id)
      .expect(201);
    const file = up.body.data as {
      id: string;
      name: string;
      kind: string;
      stepId: string;
      size: number;
    };
    expect(file).toMatchObject({
      name: 'màn hình lỗi.png',
      kind: 'screenshot',
      stepId: step.id,
      size: PNG.length,
    });
    await as(bao)
      .upload(
        `${base}/attachments`,
        'console.log',
        Buffer.from('TypeError: x is undefined'),
      )
      .expect(201);

    const got = await o
      .get(`${base}/attachments/${file.id}`)
      .buffer(true)
      .expect(200);
    expect(got.headers['content-type']).toBe('image/png');
    expect(got.headers['x-content-type-options']).toBe('nosniff');
    expect(got.headers['content-disposition']).toContain(
      "inline; filename*=UTF-8''m%C3%A0n",
    );
    expect(Buffer.compare(got.body as Buffer, PNG)).toBe(0);

    const detail = (await o.get(base).expect(200)).body.data as Result;
    expect(detail.attachments!.map((a) => a.kind)).toEqual([
      'screenshot',
      'log',
    ]);
    expect(detail.attachmentCount).toBe(2);

    const err = async (res: Promise<{ body: unknown }>) =>
      ((await res).body as ErrorBody).error.code;
    expect(
      await err(
        o
          .upload(`${base}/attachments`, 'evil.html', Buffer.from('<script>'))
          .expect(400),
      ),
    ).toBe('UNSUPPORTED_FILE');
    expect(
      await err(
        o
          .upload(`${base}/attachments`, 'x.svg', Buffer.from('<svg/>'))
          .expect(400),
      ),
    ).toBe('UNSUPPORTED_FILE');
    expect(await err(o.post(`${base}/attachments`).expect(400))).toBe(
      'FILE_REQUIRED',
    );
    await o
      .upload(
        `${base}/attachments`,
        'a.png',
        PNG,
        '00000000-0000-7000-8000-000000000000',
      )
      .expect(404);

    // a member can't delete someone else's file; the uploader and admins can
    await o.del(`${base}/attachments/${file.id}`).expect(204); // owner = admin+, not the uploader
    const second = (
      await as(bao).upload(`${base}/attachments`, 'b.png', PNG).expect(201)
    ).body.data as { id: string };
    const third = (
      await as(sarah).upload(`${base}/attachments`, 'c.png', PNG).expect(201)
    ).body.data as { id: string };
    expect(
      await err(as(bao).del(`${base}/attachments/${third.id}`).expect(403)),
    ).toBe('NOT_YOUR_ATTACHMENT');
    await as(bao).del(`${base}/attachments/${second.id}`).expect(204);
    await o.get(`${base}/attachments/${second.id}`).expect(404);

    // files of another run/result are not reachable through this one
    const other = await createRun(o, pid, { all: true });
    await o
      .get(
        `/projects/${pid}/runs/${other.id}/results/${r.id}/attachments/${third.id}`,
      )
      .expect(404);
  });

  it('comments: author edits, author or admin deletes', async () => {
    const { owner, o, pid } = await setup();
    const bao = await addMember(owner, 'Bao', 'bao@aurora.dev', 'member');
    const vy = await addMember(owner, 'Vy', 'vy@aurora.dev', 'viewer');
    const run = await createRun(o, pid, { all: true });
    const [r] = await results(o, pid, run.id);
    const base = `/projects/${pid}/runs/${run.id}/results/${r.id}/comments`;

    const c = (
      await as(bao).post(base, { body: '  OTP never arrives  ' }).expect(201)
    ).body.data as {
      id: string;
      body: string;
      author: { id: string };
    };
    expect(c).toMatchObject({
      body: 'OTP never arrives',
      author: { id: bao.userId },
    });
    await as(vy).post(base, { body: 'hi' }).expect(403);
    await as(bao).post(base, { body: '   ' }).expect(400);

    expect(
      (
        (await o.patch(`${base}/${c.id}`, { body: 'hijack' }).expect(403))
          .body as ErrorBody
      ).error.code,
    ).toBe('NOT_YOUR_COMMENT');
    await as(bao)
      .patch(`${base}/${c.id}`, { body: 'OTP arrives after 2 min' })
      .expect(200);
    const list = (await as(vy).get(base).expect(200)).body.data as {
      body: string;
    }[];
    expect(list.map((x) => x.body)).toEqual(['OTP arrives after 2 min']);

    const mine = (await o.post(base, { body: 'Owner note' }).expect(201)).body
      .data as { id: string };
    await as(bao).del(`${base}/${mine.id}`).expect(403);
    await o.del(`${base}/${c.id}`).expect(204); // owner is admin+
    await o.del(`${base}/${c.id}`).expect(404);
    expect((await results(o, pid, run.id))[0].commentCount).toBe(1);
  });

  it('deletes a run (creator or admin), resets case last results; runs stay inside their project', async () => {
    const { owner, o, pid, c1 } = await setup();
    const bao = await addMember(owner, 'Bao', 'bao@aurora.dev', 'member');
    const run = await createRun(o, pid, { caseIds: [c1] });
    const [r] = await results(o, pid, run.id);
    await o
      .patch(`/projects/${pid}/runs/${run.id}/results/${r.id}`, {
        status: 'failed',
      })
      .expect(200);
    await o
      .upload(
        `/projects/${pid}/runs/${run.id}/results/${r.id}/attachments`,
        'a.png',
        PNG,
      )
      .expect(201);

    // another project of the same workspace can't reach the run
    const other = (
      (
        await o
          .post(`/workspaces/${owner.workspaceId}/projects`, {
            key: 'OTH',
            name: 'Other',
          })
          .expect(201)
      ).body.data as { id: string }
    ).id;
    await o.get(`/projects/${other}/runs/${run.id}`).expect(404);
    await o.get(`/projects/${other}/runs/${run.id}/results`).expect(404);
    await o.get(`/projects/${pid}/runs/not-a-uuid`).expect(404);

    const baoRun = await createRun(as(bao), pid, { caseIds: [c1] });
    expect(
      (
        (await as(bao).del(`/projects/${pid}/runs/${run.id}`).expect(403))
          .body as ErrorBody
      ).error.code,
    ).toBe('NOT_YOUR_RUN');
    await as(bao).del(`/projects/${pid}/runs/${baoRun.id}`).expect(204);
    await o.del(`/projects/${pid}/runs/${run.id}`).expect(204);
    await o.get(`/projects/${pid}/runs/${run.id}`).expect(404);

    const tc = (await o.get(`/projects/${pid}/test-cases/${c1}`).expect(200))
      .body.data as { lastResult: string; lastRunAt: string | null };
    expect(tc).toMatchObject({ lastResult: 'not_run', lastRunAt: null });

    const list = await o.get(`/projects/${pid}/runs?kind=manual`).expect(200);
    expect(list.body.meta).toMatchObject({ total: 0, page: 1 });
  });

  it('lists runs newest first with filters and pagination', async () => {
    const { o, pid } = await setup();
    await createRun(o, pid, { all: true, name: 'Smoke 1' });
    const r2 = await createRun(o, pid, {
      all: true,
      name: 'Regression 2',
      environment: 'uat',
    });
    await o.post(`/projects/${pid}/runs/${r2.id}/complete`).expect(200);

    const all = await o.get(`/projects/${pid}/runs?pageSize=1`).expect(200);
    expect((all.body.data as Run[]).map((r) => r.name)).toEqual([
      'Regression 2',
    ]);
    expect(all.body.meta).toMatchObject({ total: 2, pageSize: 1 });
    expect(
      (
        (await o.get(`/projects/${pid}/runs?status=running`).expect(200)).body
          .data as Run[]
      ).map((r) => r.name),
    ).toEqual(['Smoke 1']);
    expect(
      (
        (await o.get(`/projects/${pid}/runs?environment=uat`).expect(200)).body
          .data as Run[]
      ).length,
    ).toBe(1);
    expect(
      (
        (await o.get(`/projects/${pid}/runs?q=%232`).expect(200)).body
          .data as Run[]
      ).map((r) => r.number),
    ).toEqual([2]);
    await o.get(`/projects/${pid}/runs?status=done`).expect(400);

    const renamed = (
      await o
        .patch(`/projects/${pid}/runs/${r2.id}`, {
          name: 'Regression 2.0',
          build: '',
        })
        .expect(200)
    ).body.data as Run;
    expect(renamed).toMatchObject({ name: 'Regression 2.0', build: null });
  });

  it('reports a run as JSON and as an Excel workbook (any member; outsiders get 404)', async () => {
    const { owner, o, pid, suite } = await setup();
    const run = await createRun(o, pid, {
      suiteIds: [suite],
      build: '2.3.0',
      name: 'Hồi quy v2.3',
    });
    const [qr] = await results(o, pid, run.id);
    const base = `/projects/${pid}/runs/${run.id}/results/${qr.id}`;
    const report = `/projects/${pid}/runs/${run.id}/report`;
    const steps = ((await o.get(base).expect(200)).body.data as Result).steps!;
    await o
      .patch(`${base}/steps/${steps[1].id}`, {
        status: 'failed',
        actual: 'Spinner',
      })
      .expect(200);
    await o.patch(base, { actualResult: 'Payment stuck' }).expect(200);
    await o.post(`${base}/comments`, { body: 'See BUG-7' }).expect(201);
    await o.upload(`${base}/attachments`, 'shot.png', PNG).expect(201);

    const viewer = await addMember(owner, 'Vy', 'vy@aurora.dev', 'viewer');
    const json = (await as(viewer).get(report).expect(200)).body.data as {
      project: { key: string };
      run: { number: number };
      summary: { executed: number; passRate: number | null };
      results: {
        title: string;
        status: string;
        steps: { status: string }[];
        comments: { body: string }[];
        attachments: { name: string }[];
      }[];
    };
    expect(json.project.key).toBe('PAY');
    expect(json.summary).toEqual({ executed: 1, passRate: 0 });
    expect(json.results[0]).toMatchObject({
      title: 'Pay with QR',
      status: 'failed',
      comments: [{ body: 'See BUG-7' }],
      attachments: [{ name: 'shot.png' }],
    });
    expect(json.results[0].steps.map((x) => x.status)).toEqual([
      'not_run',
      'failed',
    ]);

    const res = await as(viewer)
      .get(`${report}/xlsx?tz=Asia/Ho_Chi_Minh`)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    expect(res.headers['content-disposition']).toContain(
      'PAY-run-1-Hoi-quy-v2-3.xlsx',
    );
    const wb = new ExcelJS.Workbook();
    const body = res.body as Buffer;
    await wb.xlsx.load(
      body.buffer.slice(
        body.byteOffset,
        body.byteOffset + body.byteLength,
      ) as ArrayBuffer,
    );
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      'Summary',
      'Results',
      'Steps',
    ]);
    const rows = wb.getWorksheet('Results')!;
    const headers = rows.getRow(1).values as string[];
    const cell = (header: string) =>
      rows.getRow(2).getCell(headers.indexOf(header)).value;
    expect(cell('Title')).toBe('Pay with QR');
    expect(cell('Status')).toBe('Failed');
    expect(cell('Preconditions')).toBe('Signed in');
    expect(cell('Actual result')).toBe('Payment stuck\n2. Spinner');
    expect(cell('Failed / blocked steps')).toBe('Step 2 Failed: Spinner');
    expect(cell('Comments')).toBe('Linh: See BUG-7');
    expect(wb.getWorksheet('Steps')!.rowCount).toBe(1 + 4); // header + 2 cases × 2 steps

    await o
      .get(`${report}/xlsx?tz=${encodeURIComponent('x; DROP')}`)
      .expect(400);
    const stranger = await signUp('Eve', 'eve@evil.dev');
    await as(stranger).get(report).expect(404);
    await o.get(`/projects/${pid}/runs/not-a-uuid/report/xlsx`).expect(404);
  });
});
