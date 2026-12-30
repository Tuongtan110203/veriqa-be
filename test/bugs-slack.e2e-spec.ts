import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { DB, type Database } from '../src/db/database.module';
import { SlackClient } from '../src/modules/integrations/slack-client';
import { SlackService } from '../src/modules/integrations/services/slack.service';
import { Mailer } from '../src/modules/mail/mailer';
import {
  CapturingMailer,
  type ErrorBody,
  sessionCookie,
  TEST_PASSWORD,
  emptyTables,
} from './test-app';

class FakeSlack extends SlackClient {
  readonly sent: { url: string; text: string }[] = [];
  fail: string | null = null;
  post(url: string, text: string): Promise<void> {
    if (this.fail) return Promise.reject(new Error(this.fail));
    this.sent.push({ url, text });
    return Promise.resolve();
  }
}

/** One passed and one flaky test: the run counts as passed. */
const MIXED = [
  { title: 'x', status: 'passed' },
  { title: 'y', status: 'flaky' },
];

const HOOK = 'https://hooks.slack.com/services/T000/B000/abcDEF123';

describe('Bug tracking & Slack notifications (e2e)', () => {
  const slack = new FakeSlack();
  const mailer = new CapturingMailer();
  let app: INestApplication<App>;
  let db: Database;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const ref = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Mailer)
      .useValue(mailer)
      .overrideProvider(SlackClient)
      .useValue(slack)
      .compile();
    app = ref.createNestApplication();
    setupApp(app);
    await app.init();
    db = app.get<Database>(DB);
    if (!/veriqa_test/.test(process.env.DATABASE_URL ?? ''))
      throw new Error('e2e tests must run against veriqa_test');
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    slack.sent.length = 0;
    slack.fail = null;
    await emptyTables(db);
  });

  async function signUp(email: string, workspace: string) {
    await http()
      .post('/auth/register')
      .send({ name: 'Owner', email, workspace, password: TEST_PASSWORD })
      .expect(201);
    const res = await http()
      .post('/auth/verify-email')
      .send({ email, code: mailer.lastCode(email) })
      .expect(200);
    const cookie = sessionCookie(res);
    const me = await http().get('/me').set('Cookie', cookie).expect(200);
    return {
      cookie,
      userId: me.body.data.user.id as string,
      workspaceId: me.body.data.workspaces[0].id as string,
    };
  }

  async function invite(
    owner: { cookie: string; workspaceId: string },
    email: string,
    role: string,
  ) {
    await http()
      .post(`/workspaces/${owner.workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .send({ email, role })
      .expect(201);
    const res = await http()
      .post('/auth/register')
      .send({
        name: role,
        email,
        password: TEST_PASSWORD,
        invitationToken: mailer.lastLinkToken(email),
      })
      .expect(201);
    const cookie = sessionCookie(res);
    const me = await http().get('/me').set('Cookie', cookie).expect(200);
    return { cookie, userId: me.body.data.user.id as string };
  }

  async function setup() {
    const owner = await signUp('owner@veriqa.test', 'Acme');
    const project = await http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'PAY', name: 'Pay <b>' })
      .expect(201);
    const projectId = project.body.data.id as string;
    const made = await http()
      .post(`/projects/${projectId}/test-cases`)
      .set('Cookie', owner.cookie)
      .send({
        title: 'Top up wallet',
        steps: [{ action: 'Go', expected: 'Ok' }],
      })
      .expect(201);
    return {
      owner,
      projectId,
      caseId: made.body.data.id as string,
      caseCode: made.body.data.code as string,
    };
  }

  type Ctx = Awaited<ReturnType<typeof setup>>;

  /** A manual run with its single test marked as given, then completed. */
  async function finishRun(c: Ctx, status: 'failed' | 'passed') {
    const run = await http()
      .post(`/projects/${c.projectId}/runs`)
      .set('Cookie', c.owner.cookie)
      .send({
        name: '<!channel> nightly',
        environment: 'staging',
        caseIds: [c.caseId],
      })
      .expect(201);
    const runId = run.body.data.id as string;
    const rows = await http()
      .get(`/projects/${c.projectId}/runs/${runId}/results`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    const resultId = rows.body.data[0].id as string;
    await http()
      .patch(`/projects/${c.projectId}/runs/${runId}/results/${resultId}`)
      .set('Cookie', c.owner.cookie)
      .send({ status, actualResult: 'Balance did not change' })
      .expect(200);
    await http()
      .post(`/projects/${c.projectId}/runs/${runId}/complete`)
      .set('Cookie', c.owner.cookie)
      .expect((r) => {
        if (r.status >= 300) throw new Error(JSON.stringify(r.body));
      });
    return { runId, resultId };
  }

  const bugs = (c: Ctx, path = '') => `/projects/${c.projectId}/bugs${path}`;

  it('reports a bug from a failed test and walks its life cycle', async () => {
    const c = await setup();
    const { runId, resultId } = await finishRun(c, 'failed');

    const made = await http()
      .post(bugs(c))
      .set('Cookie', c.owner.cookie)
      .send({ resultId, severity: 'high' })
      .expect(201);
    const bug = made.body.data;
    expect(bug).toMatchObject({
      code: 'BUG-1',
      severity: 'high',
      status: 'open',
      environment: 'staging',
      testCaseCode: c.caseCode,
      testCaseId: c.caseId,
      runId,
      resultId,
      resolvedAt: null,
    });
    expect(bug.title).toBe(`${c.caseCode} Top up wallet`);
    expect(bug.actualResult).toBe('Balance did not change');
    expect(bug.description).toContain('Found in run #1');

    const url = bugs(c, `/${bug.id as string}`);
    const patch = (body: object) =>
      http().patch(url).set('Cookie', c.owner.cookie).send(body);
    const resolved = await patch({
      status: 'resolved',
      assigneeId: c.owner.userId,
    }).expect(200);
    expect(resolved.body.data.resolvedAt).not.toBeNull();
    const closed = await patch({ status: 'closed' }).expect(200);
    expect(closed.body.data.resolvedAt).toBe(resolved.body.data.resolvedAt);
    const reopened = await patch({ status: 'open', assigneeId: null }).expect(
      200,
    );
    expect(reopened.body.data).toMatchObject({
      resolvedAt: null,
      assignee: null,
    });
    await patch({}).expect(200);
    for (const body of [
      { status: 'done' },
      { status: null },
      { severity: 'urgent' },
      { title: 'ab' },
      { assigneeId: 'x' },
      { number: 9 },
    ])
      await patch(body).expect(400);

    // deleting the run keeps the bug
    await http()
      .delete(`/projects/${c.projectId}/runs/${runId}`)
      .set('Cookie', c.owner.cookie)
      .expect(204);
    const kept = await http()
      .get(url)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(kept.body.data).toMatchObject({ runId: null, resultId: null });
  });

  it('fills reproduction steps and copies evidence from a failed test', async () => {
    const c = await setup();
    const member = await invite(c.owner, 'mem@veriqa.test', 'member');
    const viewer = await invite(c.owner, 'view@veriqa.test', 'viewer');
    const made = await http()
      .post(`/projects/${c.projectId}/test-cases`)
      .set('Cookie', c.owner.cookie)
      .send({
        title: 'Transfer money',
        preconditions: 'Wallet holds 100k',
        steps: [
          { action: 'Open Transfer', expected: 'Form shows' },
          { action: 'Send 50k', data: 'to 0901', expected: 'Balance is 50k' },
          { action: 'Open history', expected: 'Transfer listed' },
        ],
      })
      .expect(201);
    const caseId = made.body.data.id as string;
    const run = await http()
      .post(`/projects/${c.projectId}/runs`)
      .set('Cookie', c.owner.cookie)
      .send({
        name: 'Regression',
        environment: 'production',
        caseIds: [caseId],
      })
      .expect(201);
    const runId = run.body.data.id as string;
    const base = `/projects/${c.projectId}/runs/${runId}/results`;
    const rows = await http().get(base).set('Cookie', c.owner.cookie);
    const resultId = rows.body.data[0].id as string;
    const detail = await http()
      .get(`${base}/${resultId}`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    const steps = detail.body.data.steps as { id: string }[];
    await http()
      .patch(`${base}/${resultId}/steps/${steps[1].id}`)
      .set('Cookie', c.owner.cookie)
      .send({ status: 'failed', actual: 'Balance still 100k' })
      .expect(200);
    await http()
      .post(`${base}/${resultId}/attachments`)
      .set('Cookie', c.owner.cookie)
      .attach('file', Buffer.from('PNGDATA'), 'màn hình.png')
      .expect(201);

    // the draft the form shows
    const draft = await http()
      .get(bugs(c, `/draft?resultId=${resultId}`))
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(draft.body.data).toMatchObject({
      environment: 'production',
      expectedResult: 'Balance is 50k',
      actualResult: 'Balance still 100k',
      evidence: [{ name: 'màn hình.png', kind: 'screenshot', size: 7 }],
    });
    const repro = draft.body.data.stepsToReproduce as string;
    expect(repro).toContain('Wallet holds 100k');
    expect(repro).toContain('1. Open Transfer');
    expect(repro).toContain('2. Send 50k (to 0901)');
    expect(repro).not.toContain('Open history'); // stops at the failed step
    await http()
      .get(bugs(c, `/draft?resultId=${c.caseId}`))
      .set('Cookie', c.owner.cookie)
      .expect(404);
    await http()
      .get(bugs(c, `/draft?resultId=${resultId}`))
      .set('Cookie', viewer.cookie)
      .expect(403);
    const fromCase = await http()
      .get(bugs(c, `/draft?testCaseId=${caseId}`))
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(fromCase.body.data.stepsToReproduce).toContain('3. Open history');
    expect(fromCase.body.data.expectedResult).toBe('Transfer listed');

    // create: details saved, QA = reporter, evidence copied
    const created = await http()
      .post(bugs(c))
      .set('Cookie', c.owner.cookie)
      .send({
        resultId,
        priority: 'high',
        foundInVersion: '1.4.0',
        assigneeId: member.userId,
      })
      .expect(201);
    const bug = created.body.data;
    expect(bug).toMatchObject({
      priority: 'high',
      foundInVersion: '1.4.0',
      fixedInVersion: '',
      resolution: null,
      expectedResult: 'Balance is 50k',
      actualResult: 'Balance still 100k',
      assignee: { id: member.userId },
      qaAssignee: { id: c.owner.userId },
    });
    expect(bug.stepsToReproduce).toBe(repro);
    expect(bug.attachments).toHaveLength(1);
    const url = bugs(c, `/${bug.id as string}`);
    const fileUrl = `${url}/attachments/${bug.attachments[0].id as string}`;

    // the bug keeps its copy when the run is deleted
    await http()
      .delete(`/projects/${c.projectId}/runs/${runId}`)
      .set('Cookie', c.owner.cookie)
      .expect(204);
    const file = await http()
      .get(fileUrl)
      .set('Cookie', viewer.cookie)
      .buffer(true)
      .parse((res, cb) => {
        const parts: Buffer[] = [];
        res.on('data', (d: Buffer) => parts.push(d));
        res.on('end', () => cb(null, Buffer.concat(parts)));
      })
      .expect(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.headers['content-security-policy']).toContain('sandbox');
    expect((file.body as Buffer).toString()).toBe('PNGDATA');

    // uploads
    const upload = (cookie: string, name: string, body = 'x') =>
      http()
        .post(`${url}/attachments`)
        .set('Cookie', cookie)
        .attach('file', Buffer.from(body), name);
    const html = await upload(member.cookie, 'x.html').expect(400);
    expect((html.body as ErrorBody).error.code).toBe('BUG_UNSUPPORTED_FILE');
    const none = await http()
      .post(`${url}/attachments`)
      .set('Cookie', member.cookie)
      .expect(400);
    expect((none.body as ErrorBody).error.code).toBe('BUG_FILE_REQUIRED');
    await upload(viewer.cookie, 'a.png').expect(403);
    const mine = await upload(member.cookie, 'log.txt', 'trace').expect(201);
    expect(mine.body.data).toMatchObject({ name: 'log.txt', kind: 'log' });
    // only the uploader or an admin removes a file
    await http().delete(fileUrl).set('Cookie', member.cookie).expect(403);
    await http()
      .delete(`${url}/attachments/${mine.body.data.id as string}`)
      .set('Cookie', member.cookie)
      .expect(204);
    await http().delete(fileUrl).set('Cookie', c.owner.cookie).expect(204);
    await http().get(fileUrl).set('Cookie', c.owner.cookie).expect(404);
    await http()
      .get(`${url}/attachments/not-a-uuid`)
      .set('Cookie', c.owner.cookie)
      .expect(404);

    // resolution only on a finished bug; reopening clears it
    const patch = (body: object) =>
      http().patch(url).set('Cookie', c.owner.cookie).send(body).expect(200);
    expect((await patch({ resolution: 'fixed' })).body.data.resolution).toBe(
      null,
    );
    const fixed = await patch({
      status: 'resolved',
      resolution: 'fixed',
      fixedInVersion: '1.4.1',
      qaAssigneeId: member.userId,
    });
    expect(fixed.body.data).toMatchObject({
      resolution: 'fixed',
      fixedInVersion: '1.4.1',
      qaAssignee: { id: member.userId },
    });
    expect((await patch({ status: 'closed' })).body.data.resolution).toBe(
      'fixed',
    );
    expect((await patch({ status: 'open' })).body.data.resolution).toBe(null);
    await http()
      .patch(url)
      .set('Cookie', c.owner.cookie)
      .send({ resolution: 'nope' })
      .expect(400);
    await http()
      .patch(url)
      .set('Cookie', c.owner.cookie)
      .send({ qaAssigneeId: c.caseId })
      .expect(400);
    await patch({ qaAssigneeId: null });

    // a cluster-less, source-less bug has no draft fields; copyEvidence:false skips the files
    const bare = await http()
      .post(bugs(c))
      .set('Cookie', c.owner.cookie)
      .send({ title: 'Typo', qaAssigneeId: null })
      .expect(201);
    expect(bare.body.data).toMatchObject({
      stepsToReproduce: '',
      qaAssignee: null,
      attachments: [],
    });
  });

  it('validates input and filters the list', async () => {
    const c = await setup();
    const create = (body: object) =>
      http().post(bugs(c)).set('Cookie', c.owner.cookie).send(body);
    const none = await create({}).expect(400);
    expect((none.body as ErrorBody).error.code).toBe('BUG_TITLE_REQUIRED');
    await create({ title: 'ab' }).expect(400);
    await create({ title: 'x'.repeat(301) }).expect(400);
    await create({ title: 'abc', description: 'y'.repeat(20_001) }).expect(400);
    await create({ title: 'abc', resultId: c.caseId }).expect(404);
    const stranger = await create({
      title: 'abc',
      assigneeId: c.caseId,
    }).expect(400);
    expect((stranger.body as ErrorBody).error.code).toBe(
      'BUG_ASSIGNEE_NOT_MEMBER',
    );

    await create({ title: 'Login 100% broken', severity: 'critical' }).expect(
      201,
    );
    await create({
      title: 'Typo',
      testCaseId: c.caseId,
      assigneeId: c.owner.userId,
    }).expect(201);
    const count = async (query: string) => {
      const res = await http()
        .get(bugs(c, query))
        .set('Cookie', c.owner.cookie)
        .expect(200);
      return res.body.meta.total as number;
    };
    expect(await count('')).toBe(2);
    expect(await count('?severity=critical')).toBe(1);
    expect(await count('?status=open,in_progress')).toBe(2);
    expect(await count('?status=closed')).toBe(0);
    // "me" = developer or QA; the reporter is the QA of both by default
    expect(await count('?assignee=me')).toBe(2);
    expect(await count(`?assignee=${c.owner.userId}`)).toBe(1);
    expect(await count('?assignee=none')).toBe(1);
    expect(await count('?q=bug-2')).toBe(1);
    expect(await count('?q=100%25')).toBe(1);
    expect(await count('?q=%25')).toBe(1);
    expect(await count(`?testCaseId=${c.caseId}`)).toBe(1);
    await http()
      .get(bugs(c, '?pageSize=101'))
      .set('Cookie', c.owner.cookie)
      .expect(400);
    await http()
      .get(bugs(c, '?status=nope'))
      .set('Cookie', c.owner.cookie)
      .expect(400);
  });

  it('applies the role matrix and keeps workspaces apart', async () => {
    const c = await setup();
    const member = await invite(c.owner, 'mem@veriqa.test', 'member');
    const viewer = await invite(c.owner, 'view@veriqa.test', 'viewer');
    const outsider = await signUp('eve@veriqa.test', 'Evil');

    const made = await http()
      .post(bugs(c))
      .set('Cookie', c.owner.cookie)
      .send({ title: 'Owner bug' })
      .expect(201);
    const url = bugs(c, `/${made.body.data.id as string}`);

    await http().get(url).expect(401);
    await http().get(url).set('Cookie', viewer.cookie).expect(200);
    await http()
      .post(bugs(c))
      .set('Cookie', viewer.cookie)
      .send({ title: 'nope' })
      .expect(403);
    await http()
      .patch(url)
      .set('Cookie', viewer.cookie)
      .send({ status: 'closed' })
      .expect(403);
    await http()
      .post(`${url}/comments`)
      .set('Cookie', viewer.cookie)
      .send({ body: 'hi' })
      .expect(403);
    await http().get(url).set('Cookie', outsider.cookie).expect(404);
    await http().get(bugs(c)).set('Cookie', outsider.cookie).expect(404);

    await http()
      .patch(url)
      .set('Cookie', member.cookie)
      .send({ status: 'in_progress' })
      .expect(200);
    await http().delete(url).set('Cookie', member.cookie).expect(403);

    const commented = await http()
      .post(`${url}/comments`)
      .set('Cookie', c.owner.cookie)
      .send({ body: '  Seen it  ' })
      .expect(201);
    const comment = commented.body.data.comments[0];
    expect(comment.body).toBe('Seen it');
    await http()
      .post(`${url}/comments`)
      .set('Cookie', member.cookie)
      .send({ body: '   ' })
      .expect(400);
    await http()
      .delete(`${url}/comments/${comment.id as string}`)
      .set('Cookie', member.cookie)
      .expect(403);
    await http()
      .delete(`${url}/comments/${comment.id as string}`)
      .set('Cookie', c.owner.cookie)
      .expect(204);

    // a bug id from another project is not found through this project's route
    const other = await http()
      .post(`/workspaces/${outsider.workspaceId}/projects`)
      .set('Cookie', outsider.cookie)
      .send({ key: 'EVL', name: 'Evil' })
      .expect(201);
    await http()
      .get(
        `/projects/${other.body.data.id as string}/bugs/${made.body.data.id as string}`,
      )
      .set('Cookie', outsider.cookie)
      .expect(404);

    // a member may delete what they reported
    const own = await http()
      .post(bugs(c))
      .set('Cookie', member.cookie)
      .send({ title: 'Mine' })
      .expect(201);
    await http()
      .delete(bugs(c, `/${own.body.data.id as string}`))
      .set('Cookie', member.cookie)
      .expect(204);
    await http().delete(url).set('Cookie', c.owner.cookie).expect(204);
  });

  it('connects Slack safely and reports failed runs only', async () => {
    const c = await setup();
    const member = await invite(c.owner, 'mem@veriqa.test', 'member');
    const url = `/workspaces/${c.owner.workspaceId}/slack`;
    const put = (webhookUrl: string, cookie = c.owner.cookie) =>
      http()
        .put(url)
        .set('Cookie', cookie)
        .send({ webhookUrl, channel: '#qa' });

    for (const bad of [
      'http://hooks.slack.com/services/a/b/c',
      'https://evil.test/services/a/b/c',
      'https://hooks.slack.com.evil.test/services/a/b/c',
      'https://hooks.slack.com/services/a/b/c?x=http://localhost',
    ])
      await put(bad).expect(400);
    await put(HOOK, member.cookie).expect(403);
    await http().post(`${url}/test`).set('Cookie', c.owner.cookie).expect(404);

    slack.fail = '404 no_service';
    const refused = await put(HOOK).expect(502);
    expect((refused.body as ErrorBody).error.code).toBe(
      'SLACK_DELIVERY_FAILED',
    );
    slack.fail = null;

    const saved = await put(HOOK).expect(200);
    expect(saved.body.data).toMatchObject({ connected: true, channel: '#qa' });
    expect(JSON.stringify(saved.body)).not.toContain('abcDEF123');
    const stored = await db.execute(
      sql`select credentials_encrypted from integrations`,
    );
    expect(JSON.stringify(stored.rows)).not.toContain('hooks.slack.com');
    slack.sent.length = 0;

    await finishRun(c, 'passed');
    expect(slack.sent).toHaveLength(0);
    const { runId } = await finishRun(c, 'failed');
    expect(slack.sent).toHaveLength(1);
    expect(slack.sent[0].url).toBe(HOOK);
    expect(slack.sent[0].text).toContain('1 failed');
    expect(slack.sent[0].text).toContain(`/executions/${runId}`);
    expect(slack.sent[0].text).toContain('&lt;!channel&gt;');
    expect(slack.sent[0].text).toContain('Pay &lt;b&gt;');

    // Slack down: the run still completes, and the problem shows in Settings
    slack.fail = '500 oops';
    await finishRun(c, 'failed');
    const after = await http()
      .get(url)
      .set('Cookie', member.cookie)
      .expect(200);
    expect(after.body.data).toMatchObject({ status: 'error' });
    expect(after.body.data.lastError).toContain('500 oops');

    slack.fail = null;
    await http().delete(url).set('Cookie', c.owner.cookie).expect(204);
    slack.sent.length = 0;
    await finishRun(c, 'failed');
    expect(slack.sent).toHaveLength(0);
  });

  it('posts passed runs too when the workspace asks for all of them', async () => {
    const c = await setup();
    const member = await invite(c.owner, 'mem@veriqa.test', 'member');
    const url = `/workspaces/${c.owner.workspaceId}/slack`;
    const set = (body: object, cookie = c.owner.cookie) =>
      http().patch(url).set('Cookie', cookie).send(body);
    const connect = () =>
      http()
        .put(url)
        .set('Cookie', c.owner.cookie)
        .send({ webhookUrl: HOOK })
        .expect(200);

    const early = await set({ notifyAll: true }).expect(404);
    expect((early.body as ErrorBody).error.code).toBe('SLACK_NOT_CONNECTED');

    // off until someone switches it on
    expect((await connect()).body.data.notifyAll).toBe(false);
    for (const bad of [{}, { notifyAll: 'false' }, { notifyAll: null }])
      await set(bad).expect(400);
    await set({ notifyAll: true }, member.cookie).expect(403);
    const outsider = await signUp('out@veriqa.test', 'Out');
    await set({ notifyAll: true }, outsider.cookie).expect(404);

    const on = await set({ notifyAll: true }).expect(200);
    expect(on.body.data).toMatchObject({ connected: true, notifyAll: true });
    slack.sent.length = 0;
    const { runId } = await finishRun(c, 'passed');
    expect(slack.sent).toHaveLength(1);
    expect(slack.sent[0].text).toContain('Test run passed');
    expect(slack.sent[0].text).toContain('1 passed · 1 total');
    expect(slack.sent[0].text).not.toContain('failed');
    expect(slack.sent[0].text).toContain(`/executions/${runId}`);
    await finishRun(c, 'failed');
    expect(slack.sent).toHaveLength(2);
    expect(slack.sent[1].text).toContain('Test run failed');

    // a new webhook keeps the choice
    expect((await connect()).body.data.notifyAll).toBe(true);

    await set({ notifyAll: false }).expect(200);
    slack.sent.length = 0;
    await finishRun(c, 'passed');
    expect(slack.sent).toHaveLength(0);
    await finishRun(c, 'failed');
    expect(slack.sent).toHaveLength(1);
  });

  it('keeps the two choices of what is posted apart', async () => {
    const c = await setup();
    const url = `/workspaces/${c.owner.workspaceId}/slack`;
    const set = (body: object) =>
      http().patch(url).set('Cookie', c.owner.cookie).send(body);
    const connect = () =>
      http()
        .put(url)
        .set('Cookie', c.owner.cookie)
        .send({ webhookUrl: HOOK })
        .expect(200);
    expect((await connect()).body.data).toMatchObject({
      notifyAll: false,
      notifyStarted: true,
    });
    for (const bad of [
      { notifyStarted: 'false' },
      { notifyStarted: null },
      { notifyStarted: true, notifyAll: null },
      { notifyStarted: true, other: 1 },
    ])
      await set(bad).expect(400);
    for (const [body, notifyAll, notifyStarted] of [
      [{ notifyStarted: false }, false, false],
      [{ notifyAll: true }, true, false],
      [{ notifyAll: false, notifyStarted: true }, false, true],
      [{ notifyStarted: false }, false, false],
    ] as const)
      expect((await set(body).expect(200)).body.data).toMatchObject({
        notifyAll,
        notifyStarted,
      });
    // a new webhook keeps them, disconnecting forgets them
    expect((await connect()).body.data.notifyStarted).toBe(false);
    await http().delete(url).set('Cookie', c.owner.cookie).expect(204);
    expect((await connect()).body.data.notifyStarted).toBe(true);
  });

  it('posts CI runs by their status: flaky ones as passed, cancelled ones never', async () => {
    const c = await setup();
    const url = `/workspaces/${c.owner.workspaceId}/slack`;
    await http()
      .put(url)
      .set('Cookie', c.owner.cookie)
      .send({ webhookUrl: HOOK })
      .expect(200);
    await http()
      .patch(url)
      .set('Cookie', c.owner.cookie)
      .send({ notifyAll: true })
      .expect(200);
    const token = await http()
      .post(`/workspaces/${c.owner.workspaceId}/api-tokens`)
      .set('Cookie', c.owner.cookie)
      .send({ name: 'CI', scopes: ['results:write'] })
      .expect(201);
    const auth = `Bearer ${token.body.data.token as string}`;
    const ciRun = async (finish: object, results: object[] = MIXED) => {
      const run = await http()
        .post(`/ingest/projects/${c.projectId}/runs`)
        .set('Authorization', auth)
        .send({ name: 'CI', environment: 'staging', branch: 'main' })
        .expect(201);
      const runUrl = `/ingest/projects/${c.projectId}/runs/${(run.body.data.runId ?? run.body.data.id) as string}`;
      await http()
        .post(`${runUrl}/results`)
        .set('Authorization', auth)
        .send({
          results,
        })
        .expect(201);
      slack.sent.length = 0;
      await http()
        .patch(`${runUrl}/finish`)
        .set('Authorization', auth)
        .send(finish)
        .expect(200);
      return slack.sent.map((s) => s.text);
    };

    const [text, ...more] = await ciRun({});
    expect(more).toEqual([]);
    expect(text).toContain('Test run passed');
    expect(text).toContain('1 passed · 1 flaky · 2 total');
    expect(await ciRun({ status: 'cancelled' })).toEqual([]);

    // a failed run shows every kind of result too, so the numbers add up to the total
    const [red] = await ciRun({}, [
      ...MIXED,
      { title: 'z', status: 'flaky' },
      { title: 'a', status: 'failed', errorMessage: 'boom' },
      { title: 'b', status: 'skipped' },
      { title: 'c', status: 'not_run' },
    ]);
    expect(red).toContain('Test run failed');
    expect(red).toContain(
      '1 failed · 1 passed · 2 flaky · 1 skipped · 1 untested · 6 total',
    );
  });

  it('names blocked and retest results of a manual run and quarantined ones of CI', async () => {
    const c = await setup();
    await http()
      .put(`/workspaces/${c.owner.workspaceId}/slack`)
      .set('Cookie', c.owner.cookie)
      .send({ webhookUrl: HOOK })
      .expect(200);
    const slackText = async (run: object) => {
      slack.sent.length = 0;
      await app.get(SlackService).notifyRunFinished(c.projectId, {
        id: 'r',
        number: 1,
        name: 'Run',
        status: 'failed',
        environment: 'staging',
        branch: null,
        total: 0,
        passed: 0,
        failed: 0,
        blocked: 0,
        flaky: 0,
        skipped: 0,
        retest: 0,
        untested: 0,
        quarantined: 0,
        ...run,
      });
      return slack.sent[0].text.split('\n')[2];
    };
    expect(await slackText({ blocked: 2, retest: 1, total: 3 })).toBe(
      '0 failed · 2 blocked · 0 passed · 1 retest · 3 total',
    );
    expect(await slackText({ failed: 1, quarantined: 1, total: 2 })).toBe(
      '1 failed · 0 passed · 1 quarantined · 2 total',
    );
  });

  it('reports a failed CI run', async () => {
    const c = await setup();
    await http()
      .put(`/workspaces/${c.owner.workspaceId}/slack`)
      .set('Cookie', c.owner.cookie)
      .send({ webhookUrl: HOOK })
      .expect(200);
    slack.sent.length = 0;
    const token = await http()
      .post(`/workspaces/${c.owner.workspaceId}/api-tokens`)
      .set('Cookie', c.owner.cookie)
      .send({ name: 'CI', scopes: ['results:write'] })
      .expect(201);
    const auth = `Bearer ${token.body.data.token as string}`;
    const run = await http()
      .post(`/ingest/projects/${c.projectId}/runs`)
      .set('Authorization', auth)
      .send({ name: 'CI', environment: 'staging', branch: 'main' })
      .expect(201);
    const runId = (run.body.data.runId ?? run.body.data.id) as string;
    await http()
      .post(`/ingest/projects/${c.projectId}/runs/${runId}/results`)
      .set('Authorization', auth)
      .send({
        results: [{ title: 'x', status: 'failed', errorMessage: 'boom' }],
      })
      .expect((r) => {
        if (r.status >= 300) throw new Error(JSON.stringify(r.body));
      });
    await http()
      .patch(`/ingest/projects/${c.projectId}/runs/${runId}/finish`)
      .set('Authorization', auth)
      .send({})
      .expect(200);
    expect(slack.sent).toHaveLength(1);
    expect(slack.sent[0].text).toContain('main');
  });
});
