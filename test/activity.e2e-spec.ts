import { sql } from 'drizzle-orm';
import { createTestApp, TEST_PASSWORD } from './test-app';

jest.setTimeout(60_000);

type Line = {
  action: string;
  actor_type: string;
  actor_user_id: string | null;
  workspace_id: string | null;
  entity_type: string;
  entity_id: string | null;
  metadata: Record<string, unknown>;
};

/** Every write a person makes in the product leaves a line in the activity log. */
describe('Activity log (e2e)', () => {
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

  /** Lines are written just after the answer: wait until `n` of them are there. */
  async function lines(n: number, where = sql`true`): Promise<Line[]> {
    for (let i = 0; i < 40; i++) {
      const rows = (
        await t.db.execute(
          sql`select * from audit_log where ${where} order by id`,
        )
      ).rows as Line[];
      if (rows.length >= n) return rows;
      await new Promise((r) => setTimeout(r, 50));
    }
    return (
      await t.db.execute(
        sql`select * from audit_log where ${where} order by id`,
      )
    ).rows as Line[];
  }
  const find = (rows: Line[], action: string) =>
    rows.find((r) => r.action === action);

  it('logs creating, changing and deleting things, with who, where and what', async () => {
    const owner = await t.signUp('Owner', 'owner@veriqa.test');
    await t.db.execute(sql`delete from audit_log`);
    const ws = owner.workspaceId;

    const project = await t
      .http()
      .post(`/workspaces/${ws}/projects`)
      .set('Cookie', owner.cookie)
      .set('User-Agent', 'jest-browser')
      .send({ key: 'PAY', name: 'Payments' })
      .expect(201);
    const projectId = project.body.data.id as string;
    const created = await t
      .http()
      .post(`/projects/${projectId}/test-cases`)
      .set('Cookie', owner.cookie)
      .send({
        title: 'Pay by card',
        steps: [{ action: 'Pay', expected: 'Paid' }],
      })
      .expect(201);
    const caseId = created.body.data.id as string;
    await t
      .http()
      .patch(`/projects/${projectId}/test-cases/${caseId}`)
      .set('Cookie', owner.cookie)
      .send({ title: 'Pay by card (3DS)' })
      .expect(200);
    await t
      .http()
      .delete(`/projects/${projectId}/test-cases/${caseId}`)
      .set('Cookie', owner.cookie)
      .expect(204);
    await t
      .http()
      .post(`/workspaces/${ws}/invitations`)
      .set('Cookie', owner.cookie)
      .send({ email: 'new@veriqa.test', role: 'member' })
      .expect(201);
    // reading is not logged
    await t
      .http()
      .get(`/projects/${projectId}/test-cases`)
      .set('Cookie', owner.cookie)
      .expect(200);

    const rows = await lines(5);
    expect(rows.map((r) => r.action)).toEqual([
      'projects.create',
      'test-cases.create',
      'test-cases.update',
      'test-cases.delete',
      'invitations.create',
    ]);
    const p = find(rows, 'projects.create')!;
    expect(p).toMatchObject({
      actor_type: 'user',
      actor_user_id: owner.userId,
      workspace_id: ws,
      entity_type: 'projects',
      entity_id: projectId,
    });
    expect(p.metadata).toMatchObject({
      method: 'POST',
      route: '/workspaces/:workspaceId/projects',
      status: 201,
      label: expect.stringContaining('Payments'),
      actorEmail: 'owner@veriqa.test',
      userAgent: 'jest-browser',
      body: { key: 'PAY', name: 'Payments' },
    });
    // a project route finds its workspace; the thing acted on is named by the route
    expect(find(rows, 'test-cases.update')).toMatchObject({
      workspace_id: ws,
      entity_id: caseId,
    });
    expect(find(rows, 'test-cases.delete')!.metadata).toMatchObject({
      // a delete answers with nothing: the name comes from the earlier lines
      label: expect.stringContaining('Pay by card (3DS)'),
      method: 'DELETE',
      status: 204,
    });
  });

  it('logs sign-ins, failed ones too, and never keeps a password', async () => {
    const owner = await t.signUp('Owner', 'owner@veriqa.test');
    // signed-in requests mark the person as seen (what "online" is made of; at most one write a minute)
    await t.http().get('/me').set('Cookie', owner.cookie).expect(200);
    let seen: unknown = null;
    for (let i = 0; i < 40 && !seen; i++) {
      seen = (
        await t.db.execute(
          sql`select last_seen_at as at from users where id = ${owner.userId}`,
        )
      ).rows[0].at;
      if (!seen) await new Promise((r) => setTimeout(r, 50));
    }
    expect(seen).not.toBeNull();
    await t.db.execute(sql`delete from audit_log`);
    await t
      .http()
      .post('/auth/login')
      .send({ email: 'owner@veriqa.test', password: 'wrong-password' })
      .expect(401);
    await t
      .http()
      .post('/auth/login')
      .send({ email: 'owner@veriqa.test', password: TEST_PASSWORD })
      .expect(200);
    await t
      .http()
      .put('/me/password')
      .set('Cookie', owner.cookie)
      .send({ currentPassword: TEST_PASSWORD, newPassword: 'An0ther-secret!' });

    // the account remembers the sign-in, and keeps it after signing out (sessions do not)
    const signedIn = await t.db.execute(
      sql`select last_sign_in_at as at from users where id = ${owner.userId}`,
    );
    expect(signedIn.rows[0].at).not.toBeNull();
    await t.http().post('/auth/logout').set('Cookie', owner.cookie);
    const after = await t.db.execute(
      sql`select last_sign_in_at as at from users where id = ${owner.userId}`,
    );
    expect(after.rows[0].at).toEqual(signedIn.rows[0].at);

    const rows = await lines(3);
    const failed = find(rows, 'auth.login.failed')!;
    expect(failed).toMatchObject({
      actor_type: 'anonymous',
      actor_user_id: null,
    });
    expect(failed.metadata).toMatchObject({
      status: 401,
      error: 'INVALID_CREDENTIALS',
      actorEmail: 'owner@veriqa.test',
    });
    expect(find(rows, 'auth.login')).toMatchObject({
      actor_type: 'user',
      actor_user_id: owner.userId,
    });
    const all = JSON.stringify(rows.map((r) => r.metadata));
    expect(all).not.toContain('wrong-password');
    expect(all).not.toContain(TEST_PASSWORD);
    expect(all).not.toContain('An0ther-secret!');
    expect(all).toContain('•••');
  });

  it('keeps the history of a deleted workspace, with its name', async () => {
    const owner = await t.signUp('Owner', 'owner@veriqa.test');
    await t.db.execute(sql`delete from audit_log`);
    await t
      .http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'PAY', name: 'Payments' })
      .expect(201);
    await lines(1);
    await t.db.execute(
      sql`delete from workspaces where id = ${owner.workspaceId}`,
    );
    const rows = await lines(1);
    expect(rows[0]).toMatchObject({
      action: 'projects.create',
      workspace_id: null,
    });
    expect(rows[0].metadata.workspaceName).toEqual(expect.any(String));
  });
});
