import { sql } from 'drizzle-orm';
import { FileStorage } from '../src/modules/storage/file-storage';
import { createTestApp, type ErrorBody, TEST_PASSWORD } from './test-app';

jest.setTimeout(60_000);

describe('My data and my account (e2e)', () => {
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

  type Who = { cookie: string; userId: string; workspaceId: string };
  async function project(owner: Who, key: string) {
    const res = await t
      .http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key, name: key })
      .expect(201);
    return res.body.data.id as string;
  }
  const count = async (query: ReturnType<typeof sql>) =>
    Number((await t.db.execute(query)).rows[0].n);
  const remove = (who: Who, password = TEST_PASSWORD) =>
    t.http().delete('/me').set('Cookie', who.cookie).send({ password });

  it('gives me what is mine and nothing of other people', async () => {
    const owner = await t.signUp('Owner', 'owner@veriqa.test');
    const other = await t.signUp('Other', 'other@veriqa.test');
    const projectId = await project(owner, 'PAY');
    await t
      .http()
      .post(`/projects/${projectId}/bugs`)
      .set('Cookie', owner.cookie)
      .send({ title: 'My own report' })
      .expect(201);

    const res = await t
      .http()
      .get('/me/export')
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(res.headers['content-disposition']).toContain('attachment');
    const data = res.body.data as {
      profile: { email: string };
      bugsReported: { title: string }[];
      workspaces: unknown[];
    };
    expect(data.profile.email).toBe('owner@veriqa.test');
    expect(data.bugsReported).toMatchObject([{ title: 'My own report' }]);
    expect(data.workspaces).toHaveLength(1);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('other@veriqa.test');
    expect(text).not.toMatch(/password|token_hash|scrypt/i);
    const theirs = await t
      .http()
      .get('/me/export')
      .set('Cookie', other.cookie)
      .expect(200);
    expect(JSON.stringify(theirs.body)).not.toContain('My own report');
    await t.http().get('/me/export').expect(401);
  });

  it('keeps an account that still owns a shared workspace, then removes it with its files', async () => {
    const owner = await t.signUp('Owner', 'owner@veriqa.test', 'Solo');
    const mate = await t.signUp('Mate', 'mate@veriqa.test', 'Mates');
    const projectId = await project(owner, 'PAY');
    const storage = t.app.get(FileStorage);
    const deleted: string[][] = [];
    const spy = jest.spyOn(storage, 'delete').mockImplementation((keys) => {
      deleted.push(keys);
      return Promise.resolve();
    });
    await t.db.execute(
      sql`update projects set avatar_key = 'projects/x/avatar.png' where id = ${projectId}`,
    );
    await t.db.execute(
      sql`insert into workspace_members (workspace_id, user_id, role) values (${owner.workspaceId}, ${mate.userId}, 'member')`,
    );

    const plan = await t
      .http()
      .get('/me/deletion')
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(plan.body.data).toMatchObject({
      blockedBy: [{ name: 'Solo', others: 1 }],
      removes: [],
    });
    const wrong = await remove(owner, 'not-my-password').expect(400);
    expect((wrong.body as ErrorBody).error.code).toBe(
      'CURRENT_PASSWORD_INVALID',
    );
    const shared = await remove(owner).expect(409);
    expect((shared.body as ErrorBody).error.code).toBe(
      'ACCOUNT_OWNS_SHARED_WORKSPACE',
    );

    await t.db.execute(
      sql`delete from workspace_members where user_id = ${mate.userId} and workspace_id = ${owner.workspaceId}`,
    );
    const gone = await remove(owner).expect(204);
    expect(String(gone.headers['set-cookie'])).toContain('veriqa_session=;');
    expect(deleted.flat()).toEqual(['projects/x/avatar.png']);
    spy.mockRestore();

    await t.http().get('/me').set('Cookie', owner.cookie).expect(401);
    expect(
      await count(
        sql`select count(*) n from users where email = 'owner@veriqa.test'`,
      ),
    ).toBe(0);
    expect(
      await count(
        sql`select count(*) n from workspaces where id = ${owner.workspaceId}`,
      ),
    ).toBe(0);
    // the other person is untouched
    await t.http().get('/me').set('Cookie', mate.cookie).expect(200);
    // the address is free again
    await t.signUp('Again', 'owner@veriqa.test');
  });

  it('leaves a team’s test data behind when a member leaves', async () => {
    const owner = await t.signUp('Owner', 'owner@veriqa.test');
    const dev = await t.signUp('Dev', 'dev@veriqa.test');
    const projectId = await project(owner, 'PAY');
    await t.db.execute(
      sql`insert into workspace_members (workspace_id, user_id, role) values (${owner.workspaceId}, ${dev.userId}, 'member')`,
    );
    await t
      .http()
      .post(`/projects/${projectId}/bugs`)
      .set('Cookie', dev.cookie)
      .send({ title: 'Reported before leaving' })
      .expect(201);
    await remove(dev).expect(204);
    const bugs = await t
      .http()
      .get(`/projects/${projectId}/bugs`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(bugs.body.data).toMatchObject([
      { title: 'Reported before leaving', reporter: null },
    ]);
  });
});
