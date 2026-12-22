import { sql } from 'drizzle-orm';
import { LlmError } from '../src/modules/ai/llm-client';
import { AiJobsService } from '../src/modules/ai/services/ai-jobs.service';
import { createTestApp, type ErrorBody } from './test-app';

jest.setTimeout(90_000);

type Inbox = {
  unread: number;
  badges: { runningRuns: number; newFailures: number };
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
    // the reporter hears about the comment
    expect(await titles(c, c.owner)).toEqual(['New comment on a bug']);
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
    expect((await inbox(c, c.viewer)).badges).toEqual({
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
    expect(savoyInbox.badges).toEqual({ runningRuns: 1, newFailures: 1 });
    expect(bylInbox.badges).toEqual({ runningRuns: 0, newFailures: 0 });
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
