import { sql } from 'drizzle-orm';
import { LlmError } from '../src/modules/ai/llm-client';
import { AiJobsService } from '../src/modules/ai/services/ai-jobs.service';
import { PlanLimitsService } from '../src/modules/workspaces/services/plan-limits.service';
import { PlanRemindersService } from '../src/modules/workspaces/services/plan-reminders.service';
import { createTestApp, type ErrorBody } from './test-app';

jest.setTimeout(90_000);

type Inbox = {
  unread: number;
  badges: Record<
    | 'runningRuns'
    | 'newFailures'
    | 'requirementsToAnalyze'
    | 'casesToReview'
    | 'generatedToReview'
    | 'scriptsToReview'
    | 'openBugs'
    | 'pullRequestsToReview'
    | 'healsToReview'
    | 'openFindings'
    | 'visualToReview',
    number
  >;
  items: {
    id: string;
    kind: string;
    title: string;
    body: string;
    href: string;
    readAt: string | null;
  }[];
};

describe('Notifications and sidebar counts (e2e)', () => {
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

  async function join(workspaceId: string, name: string, role: string) {
    const u = await t.signUp(name, `${name.toLowerCase()}@veriqa.test`);
    await t.db.execute(
      sql`insert into workspace_members (workspace_id, user_id, role) values (${workspaceId}, ${u.userId}, ${role})`,
    );
    return u;
  }

  async function setup() {
    const owner = await t.signUp('Owner', 'owner@veriqa.test');
    const project = await t
      .http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'PAY', name: 'Pay' })
      .expect(201);
    const projectId = project.body.data.id as string;
    const dev = await join(owner.workspaceId, 'Dev', 'member');
    const qa = await join(owner.workspaceId, 'Qa', 'member');
    const viewer = await join(owner.workspaceId, 'Vera', 'viewer');
    return { owner, dev, qa, viewer, projectId, ws: owner.workspaceId };
  }
  type Ctx = Awaited<ReturnType<typeof setup>>;
  type Who = { cookie: string };

  async function inbox(c: Ctx, who: Who, projectId?: string): Promise<Inbox> {
    const query = projectId ? `?projectId=${projectId}` : '';
    const res = await t
      .http()
      .get(`/workspaces/${c.ws}/inbox${query}`)
      .set('Cookie', who.cookie)
      .expect(200);
    return res.body.data as Inbox;
  }
  const titles = async (c: Ctx, who: Who, projectId?: string) =>
    (await inbox(c, who, projectId)).items.map((i) => i.title).reverse();

  it('tells the people a bug concerns, never the one who did it', async () => {
    const c = await setup();
    const bugs = `/projects/${c.projectId}/bugs`;
    const created = await t
      .http()
      .post(bugs)
      .set('Cookie', c.owner.cookie)
      .send({
        title: 'Payment fails',
        assigneeId: c.dev.userId,
        qaAssigneeId: c.qa.userId,
      })
      .expect(201);
    const bugId = created.body.data.id as string;

    expect(await titles(c, c.dev)).toEqual(['A bug was assigned to you']);
    expect(await titles(c, c.qa)).toEqual(['A bug was assigned to you']);
    expect(await titles(c, c.owner)).toEqual([]);
    expect(await titles(c, c.viewer)).toEqual([]);
    expect((await inbox(c, c.dev)).items[0]).toMatchObject({
      kind: 'mention',
      body: 'Pay · BUG-1 Payment fails',
      href: `/bugs?project=${c.projectId}&bug=${bugId}`,
      readAt: null,
    });

    // saving the same assignee again is not news
    await t
      .http()
      .patch(`${bugs}/${bugId}`)
      .set('Cookie', c.owner.cookie)
      .send({ assigneeId: c.dev.userId })
      .expect(200);
    await t
      .http()
      .patch(`${bugs}/${bugId}`)
      .set('Cookie', c.dev.cookie)
      .send({ status: 'resolved' })
      .expect(200);
    await t
      .http()
      .post(`${bugs}/${bugId}/comments`)
      .set('Cookie', c.dev.cookie)
      .send({ body: 'Fixed in 1.2' })
      .expect(201);

    expect(await titles(c, c.dev)).toEqual(['A bug was assigned to you']);
    expect(await titles(c, c.qa)).toEqual([
      'A bug was assigned to you',
      'A bug is ready to verify',
      'New comment on a bug',
    ]);
    // the reporter hears that it was fixed and about the comment
    expect(await titles(c, c.owner)).toEqual([
      'A bug you reported was resolved',
      'New comment on a bug',
    ]);

    // QA sends it back: the developer hears, QA (who did it) does not
    await t
      .http()
      .patch(`${bugs}/${bugId}`)
      .set('Cookie', c.qa.cookie)
      .send({ status: 'open' })
      .expect(200);
    expect(await titles(c, c.dev)).toEqual([
      'A bug was assigned to you',
      'A bug was reopened',
    ]);
    expect(
      (await titles(c, c.qa)).filter((x) => x === 'A bug was reopened'),
    ).toEqual([]);
    // open → in progress is not a reopening
    await t
      .http()
      .patch(`${bugs}/${bugId}`)
      .set('Cookie', c.qa.cookie)
      .send({ status: 'in_progress' })
      .expect(200);
    expect(await titles(c, c.dev)).toHaveLength(2);
  });

  it('tells the reporter nothing extra when they verify the fix themselves', async () => {
    const c = await setup();
    const bugs = `/projects/${c.projectId}/bugs`;
    // no QA named: the reporter verifies
    const created = await t
      .http()
      .post(bugs)
      .set('Cookie', c.owner.cookie)
      .send({ title: 'Typo', assigneeId: c.dev.userId })
      .expect(201);
    await t
      .http()
      .patch(`${bugs}/${created.body.data.id}`)
      .set('Cookie', c.dev.cookie)
      .send({ status: 'resolved' })
      .expect(200);
    expect(await titles(c, c.owner)).toEqual(['A bug is ready to verify']);
  });

  it('tells the tester and the run creator about a comment on a test, and a failure owner when it is handed over', async () => {
    const c = await setup();
    await t
      .http()
      .post(`/projects/${c.projectId}/test-cases`)
      .set('Cookie', c.owner.cookie)
      .send({ title: 'Pays a merchant' })
      .expect(201);
    const runs = `/projects/${c.projectId}/runs`;
    const run = await t
      .http()
      .post(runs)
      .set('Cookie', c.owner.cookie)
      .send({
        name: 'Smoke',
        environment: 'staging',
        all: true,
        assigneeId: c.dev.userId,
      })
      .expect(201);
    const runId = run.body.data.id as string;
    const results = await t
      .http()
      .get(`${runs}/${runId}/results`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    const resultId = (
      (results.body.data.items ?? results.body.data) as { id: string }[]
    )[0].id;

    await t
      .http()
      .post(`${runs}/${runId}/results/${resultId}/comments`)
      .set('Cookie', c.qa.cookie)
      .send({ body: 'Button is greyed out on Safari' })
      .expect(201);
    expect(await titles(c, c.dev)).toEqual([
      'Tests assigned to you',
      'New comment on a test',
    ]);
    expect(await titles(c, c.owner)).toEqual(['New comment on a test']);
    expect(await titles(c, c.qa)).toEqual([]);
    expect((await inbox(c, c.owner)).items[0]).toMatchObject({
      body: expect.stringContaining('Button is greyed out on Safari'),
      href: `/executions/${runId}?project=${c.projectId}`,
    });
    // the tester comments on their own test: only the run creator hears
    await t
      .http()
      .post(`${runs}/${runId}/results/${resultId}/comments`)
      .set('Cookie', c.dev.cookie)
      .send({ body: 'Checked again' })
      .expect(201);
    expect(await titles(c, c.dev)).toHaveLength(2);
    expect(await titles(c, c.owner)).toHaveLength(2);

    const inserted = await t.db.execute(
      sql`insert into failure_clusters (project_id, number, fingerprint, title, error_message, status, first_seen_at, last_seen_at) values (${c.projectId}, 7, 'abc', 'Timeout', 'Timeout 30000ms', 'new', now(), now()) returning id`,
    );
    const clusterId = (inserted.rows[0] as { id: string }).id;
    const assign = (who: Who, assigneeId: string) =>
      t
        .http()
        .patch(`/projects/${c.projectId}/failures/${clusterId}`)
        .set('Cookie', who.cookie)
        .send({ assigneeId })
        .expect(200);
    await assign(c.owner, c.qa.userId);
    await assign(c.owner, c.qa.userId); // the same person again is not news
    expect(await titles(c, c.qa)).toEqual(['A failure was assigned to you']);
    expect((await inbox(c, c.qa)).items[0]).toMatchObject({
      body: 'Pay · FA-7 Timeout',
      href: `/failure-analysis?project=${c.projectId}`,
    });
    await assign(c.qa, c.qa.userId); // taking it yourself tells nobody
    expect(await titles(c, c.qa)).toHaveLength(1);
  });

  it('counts open runs, reports a failed one and the tests handed out', async () => {
    const c = await setup();
    await t
      .http()
      .post(`/projects/${c.projectId}/test-cases`)
      .set('Cookie', c.owner.cookie)
      .send({ title: 'Pays a merchant' })
      .expect(201);
    const runs = `/projects/${c.projectId}/runs`;
    const run = await t
      .http()
      .post(runs)
      .set('Cookie', c.owner.cookie)
      .send({
        name: 'Smoke',
        environment: 'staging',
        all: true,
        assigneeId: c.dev.userId,
      })
      .expect(201);
    const runId = run.body.data.id as string;

    expect(await titles(c, c.dev)).toEqual(['Tests assigned to you']);
    expect((await inbox(c, c.viewer)).badges).toMatchObject({
      runningRuns: 1,
      newFailures: 0,
    });

    const results = await t
      .http()
      .get(`${runs}/${runId}/results`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    const list = (results.body.data.items ?? results.body.data) as {
      id: string;
    }[];
    await t
      .http()
      .patch(`${runs}/${runId}/results/${list[0].id}`)
      .set('Cookie', c.owner.cookie)
      .send({ status: 'failed' })
      .expect(200);
    await t
      .http()
      .post(`${runs}/${runId}/complete`)
      .set('Cookie', c.owner.cookie)
      .expect(200);

    expect((await inbox(c, c.owner)).badges.runningRuns).toBe(0);
    expect(await titles(c, c.owner)).toEqual([]);
    expect(await titles(c, c.viewer)).toEqual(['Test run failed']);
    expect((await inbox(c, c.viewer)).items[0]).toMatchObject({
      kind: 'fail',
      body: 'Pay · #1 Smoke · 1 failed',
    });

    await t.db.execute(
      sql`insert into failure_clusters (project_id, number, fingerprint, title, error_message, status, first_seen_at, last_seen_at) values (${c.projectId}, 1, 'abc', 'Timeout', 'Timeout 30000ms', 'new', now(), now())`,
    );
    expect((await inbox(c, c.owner)).badges.newFailures).toBe(1);
  });

  it('marks only my own as read, and keeps outsiders and former members out', async () => {
    const c = await setup();
    await t
      .http()
      .patch(`/workspaces/${c.ws}/members/${c.dev.userId}`)
      .set('Cookie', c.owner.cookie)
      .send({ role: 'viewer' })
      .expect(200);
    await t
      .http()
      .post(`/projects/${c.projectId}/bugs`)
      .set('Cookie', c.owner.cookie)
      .send({ title: 'Second thing', assigneeId: c.dev.userId })
      .expect(201);

    const mine = await inbox(c, c.dev);
    expect(mine.unread).toBe(2);
    expect(mine.items.map((i) => i.title)).toContain('Your role was changed');

    const read = `/workspaces/${c.ws}/inbox/read`;
    // someone else's ids do nothing
    await t
      .http()
      .post(read)
      .set('Cookie', c.qa.cookie)
      .send({ ids: [mine.items[0].id] })
      .expect(200);
    expect((await inbox(c, c.dev)).unread).toBe(2);

    const one = await t
      .http()
      .post(read)
      .set('Cookie', c.dev.cookie)
      .send({ ids: [mine.items[0].id] })
      .expect(200);
    expect((one.body.data as Inbox).unread).toBe(1);
    const all = await t
      .http()
      .post(read)
      .set('Cookie', c.dev.cookie)
      .send({})
      .expect(200);
    expect((all.body.data as Inbox).unread).toBe(0);

    for (const ids of [[], ['nope']]) {
      const bad = await t
        .http()
        .post(read)
        .set('Cookie', c.dev.cookie)
        .send({ ids })
        .expect(400);
      expect((bad.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
    }

    // another workspace of theirs does not show these
    const own = await t
      .http()
      .get(`/workspaces/${c.dev.workspaceId}/inbox`)
      .set('Cookie', c.dev.cookie)
      .expect(200);
    expect((own.body.data as Inbox).items).toEqual([]);

    await t
      .http()
      .delete(`/workspaces/${c.ws}/members/${c.dev.userId}`)
      .set('Cookie', c.owner.cookie)
      .expect(204);
    await t
      .http()
      .get(`/workspaces/${c.ws}/inbox`)
      .set('Cookie', c.dev.cookie)
      .expect(404);
  });

  it('tells the admins when an invitation is used', async () => {
    const c = await setup();
    const admin = await join(c.ws, 'Ada', 'admin');
    const invite = await t
      .http()
      .post(`/workspaces/${c.ws}/invitations`)
      .set('Cookie', c.owner.cookie)
      .send({ email: 'new@veriqa.test', role: 'member' })
      .expect(201);
    const token = new URL(
      invite.body.data.inviteUrl as string,
    ).searchParams.get('token');
    await t
      .http()
      .post('/auth/register')
      .send({
        name: 'Newbie',
        email: 'new@veriqa.test',
        password: 'Sup3r-secret',
        invitationToken: token,
      })
      .expect(201);

    expect(await titles(c, c.owner)).toEqual(['Someone joined the workspace']);
    expect(await titles(c, admin)).toEqual(
      expect.arrayContaining([
        'A teammate was invited to the workspace',
        'Someone joined the workspace',
      ]),
    );
    expect(await titles(c, c.dev)).toEqual([]);
  });

  it('tells whoever started a background AI job how it ended, and only them', async () => {
    const c = await setup();
    const jobs = t.app.get(AiJobsService);
    const start = () =>
      jobs.begin({
        workspaceId: c.ws,
        projectId: c.projectId,
        userId: c.dev.userId,
        kind: 'test_generation',
        tier: 'default',
        input: {},
      });
    const ok = await start();
    await jobs.execute(ok.job.id, ok.target, () => Promise.resolve({}));
    const bad = await start();
    await expect(
      jobs.execute(bad.job.id, bad.target, () =>
        Promise.reject(new LlmError('Quota used up.')),
      ),
    ).rejects.toThrow('Quota');

    expect((await inbox(c, c.dev)).items).toMatchObject([
      {
        kind: 'fail',
        title: 'Test generation failed',
        body: 'Pay · Quota used up.',
      },
      {
        kind: 'ai',
        title: 'Test cases are ready to review',
        href: '/test-generator',
      },
    ]);
    expect(await titles(c, c.owner)).toEqual([]);
  });

  it('tells owners and admins once that the plan ends soon, then that it ended', async () => {
    const c = await setup();
    await t.db.execute(
      sql`update workspace_members set role = 'admin' where user_id = ${c.dev.userId}`,
    );
    const DAY = 24 * 60 * 60_000;
    const ends = new Date(Date.now() + 2 * DAY);
    await t.db.execute(
      sql`update workspaces set plan = 'team', plan_cycle = 'monthly', plan_expires_at = ${ends.toISOString()} where id = ${c.ws}`,
    );
    const reminders = t.app.get(PlanRemindersService);
    // not yet: more than 3 days before the end
    await reminders.runChecks(new Date(ends.getTime() - 4 * DAY));
    expect(await titles(c, c.owner)).toEqual([]);

    await reminders.runChecks();
    await reminders.runChecks(); // the next hourly check repeats nothing
    expect(await titles(c, c.owner)).toEqual(['Your plan ends soon']);
    expect(await titles(c, c.dev)).toEqual(['Your plan ends soon']);
    expect(await titles(c, c.qa)).toEqual([]);
    expect((await inbox(c, c.owner)).items[0]).toMatchObject({
      kind: 'info',
      body: `Team · ends ${ends.toISOString().slice(0, 10)}`,
      href: '/settings?tab=billing',
    });

    const later = new Date(ends.getTime() + DAY);
    await reminders.runChecks(later);
    await reminders.runChecks(later);
    expect(await titles(c, c.owner)).toEqual([
      'Your plan ends soon',
      'Your plan has ended',
    ]);
    // long gone: not announced
    await t.db.execute(
      sql`update workspaces set plan_expires_at = ${new Date(Date.now() - 30 * DAY).toISOString()} where id = ${c.ws}`,
    );
    await reminders.runChecks();
    expect(await titles(c, c.owner)).toHaveLength(2);

    // a renewed plan has a new end, so it gets its own reminder; a trial says so
    await t.db.execute(
      sql`update workspaces set plan = 'business', plan_cycle = 'trial', plan_expires_at = ${new Date(Date.now() + DAY).toISOString()} where id = ${c.ws}`,
    );
    await reminders.runChecks();
    expect((await titles(c, c.owner)).at(-1)).toBe('Your trial ends soon');
  });

  it('warns owners and admins once a month when AI turns run low and run out', async () => {
    const c = await setup();
    const limits = t.app.get(PlanLimitsService);
    await t.db.execute(
      sql`update workspaces set limit_overrides = '{"aiTurnsPerMonth": 2}'::jsonb where id = ${c.ws}`,
    );
    const jobs = t.app.get(AiJobsService);
    const start = () =>
      jobs.begin({
        workspaceId: c.ws,
        projectId: c.projectId,
        userId: c.dev.userId,
        kind: 'test_generation',
        tier: 'default',
        input: {},
      });
    limits.enabled = true;
    try {
      await start(); // 1 of 2
      expect(await titles(c, c.owner)).toEqual([]);
      await start(); // 2 of 2: 80 % reached
      await start().catch(() => undefined); // refused
      await start().catch(() => undefined); // refused again: no repeat
    } finally {
      limits.enabled = false;
    }
    await new Promise((r) => setTimeout(r, 200));
    expect(await titles(c, c.owner)).toEqual([
      'AI turns for this month are almost used up',
      'AI turns for this month are used up',
    ]);
    expect((await inbox(c, c.owner)).items[0]).toMatchObject({
      kind: 'fail',
      body: '2 of 2 turns used · Free plan',
    });
    // members do not handle the plan
    expect(await titles(c, c.dev)).toEqual([]);
  });

  it('lets each person choose what reaches them, in the app and by email', async () => {
    const c = await setup();
    const url = `/workspaces/${c.ws}/inbox/preferences`;
    const before = await t
      .http()
      .get(url)
      .set('Cookie', c.dev.cookie)
      .expect(200);
    expect(before.body.data.events).toContainEqual({
      event: 'assigned',
      app: true,
      email: false,
    });

    const save = (cookie: string, events: object[]) =>
      t.http().put(url).set('Cookie', cookie).send({ events });
    await save(c.dev.cookie, [
      { event: 'assigned', app: false, email: true },
    ]).expect(200);
    for (const bad of [
      [],
      [{ event: 'nope', app: true, email: true }],
      [{ event: 'assigned', app: 'yes', email: true }],
      [
        { event: 'assigned', app: true, email: true },
        { event: 'assigned', app: true, email: true },
      ],
    ])
      await save(c.dev.cookie, bad).expect(400);

    t.mailer.sent.length = 0;
    await t
      .http()
      .post(`/projects/${c.projectId}/bugs`)
      .set('Cookie', c.owner.cookie)
      .send({
        title: 'Payment <b>fails</b>',
        assigneeId: c.dev.userId,
        qaAssigneeId: c.qa.userId,
      })
      .expect(201);
    await new Promise((r) => setTimeout(r, 100));

    expect(await titles(c, c.dev)).toEqual([]);
    expect(await titles(c, c.qa)).toEqual(['A bug was assigned to you']);
    expect(t.mailer.sent.map((m) => m.to)).toEqual(['dev@veriqa.test']);
    expect(t.mailer.sent[0].subject).toBe('Veriqa: A bug was assigned to you');
    expect(t.mailer.sent[0].text).toContain('/bugs?project=');
    expect(t.mailer.sent[0].html).toContain('&lt;b&gt;fails');
  });

  it('notifies workspace members on project lifecycle, document upload/delete, and member removal', async () => {
    const c = await setup();

    // Document upload + delete
    const reqRes = await t
      .http()
      .post(`/projects/${c.projectId}/requirements`)
      .set('Cookie', c.owner.cookie)
      .attach('file', Buffer.from('# Checkout Spec\nUsers can pay.'), {
        filename: 'checkout.md',
        contentType: 'text/markdown',
      })
      .field('autoAnalyze', 'false')
      .expect(201);
    const reqId = (reqRes.body.data as { id: string }).id;

    await t
      .http()
      .delete(`/projects/${c.projectId}/requirements/${reqId}`)
      .set('Cookie', c.owner.cookie)
      .expect(204);

    // Project create + archive + delete
    const projRes = await t
      .http()
      .post(`/workspaces/${c.ws}/projects`)
      .set('Cookie', c.owner.cookie)
      .send({ key: 'MOB', name: 'Mobile App' })
      .expect(201);
    const projId = (projRes.body.data as { id: string }).id;

    await t
      .http()
      .post(`/projects/${projId}/archive`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    await t
      .http()
      .delete(`/projects/${projId}`)
      .set('Cookie', c.owner.cookie)
      .expect(204);

    expect(await titles(c, c.dev)).toEqual(
      expect.arrayContaining([
        'A requirement document was uploaded',
        'A requirement document was deleted',
        'A new project was created',
        'A project was archived',
        'A project was permanently deleted',
      ]),
    );
    expect(await titles(c, c.owner)).toEqual([]);
  });

  it('counts only what still waits for someone in each sidebar section', async () => {
    const c = await setup();
    const pid = c.projectId;
    const badges = async (who = c.owner) => (await inbox(c, who, pid)).badges;
    const zero = await badges();
    expect(Object.values(zero).every((n) => n === 0)).toBe(true);

    const id = async (q: ReturnType<typeof sql>) =>
      ((await t.db.execute(q)).rows[0] as { id: string }).id;
    const each = async (
      values: string[],
      insert: (v: string, i: number) => ReturnType<typeof sql>,
    ) => {
      for (const [i, v] of values.entries()) await t.db.execute(insert(v, i));
    };

    await each(
      ['draft', 'in_review', 'active', 'deprecated'],
      (v, i) =>
        sql`insert into test_cases (project_id, number, title, status) values (${pid}, ${900 + i}, ${v}, ${v}::case_status)`,
    );
    // in the bin: no longer waiting
    await t.db.execute(
      sql`insert into test_cases (project_id, number, title, status, deleted_at) values (${pid}, 950, 'gone', 'draft', now())`,
    );
    await each(
      ['queued', 'running', 'passed', 'failed', 'cancelled'],
      (v, i) =>
        sql`insert into test_runs (project_id, number, name, environment, status) values (${pid}, ${900 + i}, ${v}, 'staging', ${v}::run_status)`,
    );
    await each(
      ['open', 'in_progress', 'resolved', 'closed', 'rejected'],
      (v, i) =>
        sql`insert into bugs (project_id, number, title, status) values (${pid}, ${900 + i}, ${v}, ${v}::bug_status)`,
    );
    await each(
      ['new', 'changed', 'passed', 'approved', 'rejected'],
      (v) =>
        sql`insert into visual_snapshots (project_id, run_id, name, browser, viewport, storage_key, status) values (${pid}, (select id from test_runs where project_id = ${pid} limit 1), ${v}, 'chromium', '1366', 'x', ${v}::visual_status)`,
    );

    await each(
      ['ai_generated', 'draft', 'in_review', 'approved'],
      (v) =>
        sql`insert into scripts (project_id, path, content, status) values (${pid}, ${v + '.spec.ts'}, 'x', ${v}::script_status)`,
    );
    const runId = await id(
      sql`select id from test_runs where project_id = ${pid} limit 1`,
    );
    for (const v of [
      'pending_review',
      'auto_applied',
      'approved',
      'rejected',
    ]) {
      const resultId = await id(
        sql`insert into test_results (run_id, project_id, title) values (${runId}, ${pid}, ${v}) returning id`,
      );
      await t.db.execute(
        sql`insert into heal_events (project_id, result_id, file_path, broken_locator, status) values (${pid}, ${resultId}, 'a.spec.ts', '#a', ${v}::heal_status)`,
      );
    }

    // explorer findings wait until they are reported as a bug or dismissed
    const session = await id(
      sql`insert into explorer_sessions (project_id, target_url, max_steps, time_budget_s) values (${pid}, 'https://shop.example', 10, 60) returning id`,
    );
    const finding = (
      bug: ReturnType<typeof sql>,
      dismissed: ReturnType<typeof sql>,
    ) =>
      t.db.execute(
        sql`insert into explorer_findings (session_id, severity, kind, from_ai, title, page, evidence, bug_id, dismissed_at) values (${session}, 'high', 'bug', true, 'F', '/', 'e', ${bug}, ${dismissed})`,
      );
    await finding(sql`null`, sql`null`);
    await finding(
      sql`(select id from bugs where project_id = ${pid} limit 1)`,
      sql`null`,
    );
    await finding(sql`null`, sql`now()`);

    // generated cases wait only in the last generation of an analyzed requirement: the screen opens no other
    let number = 900;
    const requirement = (title: string, status: string) =>
      id(
        sql`insert into requirements (project_id, number, title, format, status) values (${pid}, ${number++}, ${title}, 'pdf', ${status}::analysis_status) returning id`,
      );
    const generation = async (
      reqId: string,
      ageMin: number,
      cases: string[],
    ) => {
      const job = await id(
        sql`insert into ai_jobs (workspace_id, project_id, kind, input, created_at) values (${c.ws}, ${pid}, 'test_generation', jsonb_build_object('requirementId', ${reqId}::text), now() - make_interval(mins => ${ageMin}::int)) returning id`,
      );
      if (!cases.length) return; // a generation that failed
      const scenario = await id(
        sql`insert into generated_scenarios (ai_job_id, requirement_id, code, title, kind) values (${job}, ${reqId}, 'SC-1', 'S', 'positive') returning id`,
      );
      for (const v of cases)
        await t.db.execute(
          sql`insert into generated_cases (scenario_id, title, priority, type, confidence, status) values (${scenario}, 'C', 'high', 'functional', 0.9, ${v}::gen_status)`,
        );
    };
    const regenerated = await requirement('Regenerated', 'analyzed');
    await generation(regenerated, 60, ['new', 'new', 'new']);
    await generation(regenerated, 0, ['new', 'accepted', 'rejected']);
    const lastFailed = await requirement('Last one failed', 'analyzed');
    await generation(lastFailed, 60, ['new']);
    await generation(lastFailed, 0, []);
    await generation(await requirement('Not analyzed', 'failed'), 0, ['new']);
    await requirement('Uploaded', 'pending');
    await requirement('Being analyzed', 'analyzing');

    // a pull request waits while its latest analysis has undecided proposals and it is open
    const pr = (n: number, state: string) =>
      id(
        sql`insert into pull_requests (project_id, repo, number, title, branch, base_branch, head_sha, author_login, url, state) values (${pid}, 'a/b', ${n}, 'PR', 'f', 'main', 'sha', 'dev', 'https://x', ${state}::pr_state) returning id`,
      );
    const analysis = (prId: string, ageMin: number) =>
      id(
        sql`insert into pr_impact_analyses (pull_request_id, head_sha, risk_score, risk_level, selected_tests, total_tests, created_at) values (${prId}, ${`sha-${ageMin}`}, 10, 'low', 0, 0, now() - make_interval(mins => ${ageMin}::int)) returning id`,
      );
    const propose = (aId: string, status: string) =>
      t.db.execute(
        sql`insert into pr_proposed_tests (analysis_id, change_id, change_title, title, status) values (${aId}, 'c1', 'Change', 'Test', ${status}::proposed_test_status)`,
      );
    const open = await analysis(await pr(1, 'open'), 0);
    await propose(open, 'proposed');
    await propose(open, 'proposed'); // still one pull request
    await propose(await analysis(await pr(2, 'merged'), 0), 'proposed');
    const reanalyzed = await pr(3, 'open');
    await propose(await analysis(reanalyzed, 60), 'proposed'); // an older analysis
    await propose(await analysis(reanalyzed, 0), 'accepted');

    expect(await badges()).toEqual({
      ...zero,
      runningRuns: 2,
      casesToReview: 2,
      openBugs: 2,
      visualToReview: 2,
      pullRequestsToReview: 1,
      scriptsToReview: 3,
      healsToReview: 1,
      openFindings: 1,
      generatedToReview: 1,
      requirementsToAnalyze: 2, // the uploaded one and the one whose analysis failed
    });

    // a project hidden from someone does not count for them, archived projects for nobody
    await t
      .http()
      .put(`/projects/${pid}/members/${c.dev.userId}`)
      .set('Cookie', c.owner.cookie)
      .send({ role: 'none' })
      .expect((r) => {
        if (r.status >= 300) throw new Error(JSON.stringify(r.body));
      });
    expect((await inbox(c, c.dev)).badges).toEqual(zero);
    expect((await inbox(c, c.owner)).badges.openBugs).toBe(2);
    await t.db.execute(
      sql`update projects set archived_at = now() where id = ${pid}`,
    );
    expect((await inbox(c, c.owner)).badges).toEqual(zero);
  });

  it('scopes notifications, sidebar badges, and mark-all-read to the selected project', async () => {
    const c = await setup();
    const otherProj = await t
      .http()
      .post(`/workspaces/${c.ws}/projects`)
      .set('Cookie', c.owner.cookie)
      .send({ key: 'BYL', name: 'Bylateral' })
      .expect(201);
    const otherId = (otherProj.body.data as { id: string }).id;

    // Create a running run + new failure in Savoy (c.projectId) only
    await t
      .http()
      .post(`/projects/${c.projectId}/test-cases`)
      .set('Cookie', c.owner.cookie)
      .send({ title: 'Login test' })
      .expect(201);
    await t
      .http()
      .post(`/projects/${c.projectId}/runs`)
      .set('Cookie', c.owner.cookie)
      .send({ name: 'Savoy Smoke', environment: 'staging', all: true })
      .expect(201);
    await t.db.execute(
      sql`insert into failure_clusters (project_id, number, fingerprint, title, error_message, status, first_seen_at, last_seen_at) values (${c.projectId}, 1, 'fp-savoy', 'Login timeout', 'Timeout', 'new', now(), now())`,
    );

    // Assign a bug in Savoy (c.projectId) and one in Bylateral (otherId) to dev
    await t
      .http()
      .post(`/projects/${c.projectId}/bugs`)
      .set('Cookie', c.owner.cookie)
      .send({ title: 'Savoy bug', assigneeId: c.dev.userId })
      .expect(201);
    await t
      .http()
      .post(`/projects/${otherId}/bugs`)
      .set('Cookie', c.owner.cookie)
      .send({ title: 'Bylateral bug', assigneeId: c.dev.userId })
      .expect(201);

    const savoyInbox = await inbox(c, c.dev, c.projectId);
    const bylInbox = await inbox(c, c.dev, otherId);
    expect(savoyInbox.badges).toMatchObject({
      runningRuns: 1,
      newFailures: 1,
      openBugs: 1,
    });
    expect(bylInbox.badges).toMatchObject({
      runningRuns: 0,
      newFailures: 0,
      casesToReview: 0,
      openBugs: 1,
    });
    expect(savoyInbox.items.map((i) => i.body)).toContain(
      'Pay · BUG-1 Savoy bug',
    );
    expect(savoyInbox.items.map((i) => i.body)).not.toContain(
      'Bylateral · BUG-1 Bylateral bug',
    );
    expect(bylInbox.items.map((i) => i.body)).toContain(
      'Bylateral · BUG-1 Bylateral bug',
    );
    expect(bylInbox.items.map((i) => i.body)).not.toContain(
      'Pay · BUG-1 Savoy bug',
    );
    // Workspace-level notice ("A new project was created") appears in both projects
    expect(savoyInbox.items.map((i) => i.title)).toContain(
      'A new project was created',
    );
    expect(bylInbox.items.map((i) => i.title)).toContain(
      'A new project was created',
    );

    // Marking all read inside Bylateral leaves Savoy's bug notification unread
    const markedByl = await t
      .http()
      .post(`/workspaces/${c.ws}/inbox/read`)
      .set('Cookie', c.dev.cookie)
      .send({ projectId: otherId })
      .expect(200);
    expect((markedByl.body.data as Inbox).unread).toBe(0);
    expect((await inbox(c, c.dev, c.projectId)).unread).toBe(1);

    // Hidden project returns 404 and is excluded from unfiltered inbox
    await t
      .http()
      .put(`/projects/${c.projectId}/members/${c.dev.userId}`)
      .set('Cookie', c.owner.cookie)
      .send({ role: 'none' })
      .expect(200);
    await t
      .http()
      .get(`/workspaces/${c.ws}/inbox?projectId=${c.projectId}`)
      .set('Cookie', c.dev.cookie)
      .expect(404);
    const hubInbox = await inbox(c, c.dev);
    expect(hubInbox.items.map((i) => i.body)).not.toContain(
      'Pay · BUG-1 Savoy bug',
    );

    // Foreign workspace projectId -> 404, invalid UUID -> 400
    const stranger = await t.signUp('Stranger', 'stranger@veriqa.test');
    const foreignProj = await t
      .http()
      .post(`/workspaces/${stranger.workspaceId}/projects`)
      .set('Cookie', stranger.cookie)
      .send({ key: 'EXT', name: 'External' })
      .expect(201);
    const foreignId = (foreignProj.body.data as { id: string }).id;
    await t
      .http()
      .get(`/workspaces/${c.ws}/inbox?projectId=${foreignId}`)
      .set('Cookie', c.owner.cookie)
      .expect(404);
    await t
      .http()
      .get(`/workspaces/${c.ws}/inbox?projectId=not-a-uuid`)
      .set('Cookie', c.owner.cookie)
      .expect(400);
  });
});
