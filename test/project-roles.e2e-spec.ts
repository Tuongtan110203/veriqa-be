import {
  createTestApp,
  type ErrorBody,
  sessionCookie,
  TEST_PASSWORD,
} from './test-app';

type Person = { cookie: string; userId: string };
type Row = {
  userId: string;
  workspaceRole: string;
  projectRole: string | null;
  role: string;
};

describe('project roles (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let owner: Person & { workspaceId: string };
  let admin: Person;
  let member: Person;
  let viewer: Person;
  let project: string;
  let other: string;

  const invite = async (name: string, role: string): Promise<Person> => {
    const email = `${name}@veriqa.test`;
    await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .send({ email, role })
      .expect(201);
    const res = await ctx
      .http()
      .post('/auth/register')
      .send({
        name,
        email,
        password: TEST_PASSWORD,
        invitationToken: ctx.mailer.lastLinkToken(email),
      })
      .expect(201);
    const cookie = sessionCookie(res);
    const me = await ctx.http().get('/me').set('Cookie', cookie).expect(200);
    return {
      cookie,
      userId: (me.body as { data: { user: { id: string } } }).data.user.id,
    };
  };

  const createProject = async (key: string) => {
    const res = await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ name: `Project ${key}`, key })
      .expect(201);
    return (res.body as { data: { id: string } }).data.id;
  };

  const setRole = (by: Person, pid: string, userId: string, role: unknown) =>
    ctx
      .http()
      .put(`/projects/${pid}/members/${userId}`)
      .set('Cookie', by.cookie)
      .send({ role });

  const write = (who: Person, pid: string) =>
    ctx
      .http()
      .post(`/projects/${pid}/test-cases`)
      .set('Cookie', who.cookie)
      .send({ title: 'Sign in' });

  const myRole = async (who: Person, pid: string) =>
    (
      (
        await ctx
          .http()
          .get(`/projects/${pid}`)
          .set('Cookie', who.cookie)
          .expect(200)
      ).body as { data: { myRole: string } }
    ).data.myRole;

  const code = (res: { body: unknown }) => (res.body as ErrorBody).error.code;

  beforeAll(async () => {
    ctx = await createTestApp();
    await ctx.reset();
    owner = await ctx.signUp('Owner', 'owner@veriqa.test');
    admin = await invite('admin', 'admin');
    member = await invite('member', 'member');
    viewer = await invite('viewer', 'viewer');
    project = await createProject('ONE');
    other = await createProject('TWO');
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('starts with the workspace role in every project', async () => {
    expect(await myRole(member, project)).toBe('member');
    expect(await myRole(viewer, project)).toBe('viewer');
    await write(viewer, project).expect(403);
  });

  it('raises a viewer in one project only', async () => {
    await setRole(owner, project, viewer.userId, 'member').expect(200);
    await write(viewer, project).expect(201);
    expect(code(await write(viewer, other).expect(403))).toBe(
      'INSUFFICIENT_ROLE',
    );
    expect(await myRole(viewer, project)).toBe('member');
    expect(await myRole(viewer, other)).toBe('viewer');
  });

  it('lowers a member in one project only', async () => {
    await setRole(admin, project, member.userId, 'viewer').expect(200);
    await write(member, project).expect(403);
    await write(member, other).expect(201);
    const list = await ctx
      .http()
      .get(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', member.cookie)
      .expect(200);
    const roles = (
      list.body as { data: { key: string; myRole: string }[] }
    ).data.map((p) => [p.key, p.myRole]);
    expect(roles).toEqual([
      ['ONE', 'viewer'],
      ['TWO', 'member'],
    ]);
  });

  it('shows both the workspace and the project role', async () => {
    const res = await ctx
      .http()
      .get(`/projects/${project}/members`)
      .set('Cookie', viewer.cookie)
      .expect(200);
    const rows = (res.body as { data: Row[] }).data;
    expect(rows).toHaveLength(4);
    expect(rows.find((r) => r.userId === member.userId)).toMatchObject({
      workspaceRole: 'member',
      projectRole: 'viewer',
      role: 'viewer',
    });
    expect(rows.find((r) => r.userId === owner.userId)).toMatchObject({
      projectRole: null,
      role: 'owner',
    });
  });

  it('goes back to the workspace role with null', async () => {
    await setRole(owner, project, member.userId, null).expect(200);
    await write(member, project).expect(201);
  });

  it('hides a project from a member or viewer with "none"', async () => {
    await setRole(owner, project, member.userId, 'none').expect(200);
    await ctx
      .http()
      .get(`/projects/${project}`)
      .set('Cookie', member.cookie)
      .expect(404);
    await write(member, project).expect(404);

    const list = await ctx
      .http()
      .get(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', member.cookie)
      .expect(200);
    expect(
      (list.body as { data: { key: string }[] }).data.map((p) => p.key),
    ).toEqual(['TWO']);

    // Analytics must not expose the hidden project either
    await ctx
      .http()
      .get(
        `/workspaces/${owner.workspaceId}/analytics/overview?projectId=${project}`,
      )
      .set('Cookie', member.cookie)
      .expect(404);
    const overview = await ctx
      .http()
      .get(`/workspaces/${owner.workspaceId}/analytics/overview`)
      .set('Cookie', member.cookie)
      .expect(200);
    expect(
      (
        overview.body as { data: { projects: { key: string }[] } }
      ).data.projects.map((p) => p.key),
    ).toEqual(['TWO']);

    // Workspace admins still see the hidden project and can restore access
    await ctx
      .http()
      .get(`/projects/${project}`)
      .set('Cookie', owner.cookie)
      .expect(200);
    await setRole(owner, project, member.userId, null).expect(200);
    await ctx
      .http()
      .get(`/projects/${project}`)
      .set('Cookie', member.cookie)
      .expect(200);
  });

  it('lets a project admin do admin work there, but not hand out roles', async () => {
    await setRole(owner, project, member.userId, 'admin').expect(200);
    await ctx
      .http()
      .post(`/projects/${project}/archive`)
      .set('Cookie', member.cookie)
      .expect(200);
    await ctx
      .http()
      .post(`/projects/${project}/restore`)
      .set('Cookie', member.cookie)
      .expect(200);
    await setRole(member, project, viewer.userId, 'admin').expect(403);
    await setRole(owner, project, member.userId, null).expect(200);
  });

  it('refuses what makes no sense', async () => {
    await setRole(member, project, viewer.userId, 'member').expect(403);
    expect(
      code(await setRole(admin, project, owner.userId, 'viewer').expect(409)),
    ).toBe('PROJECT_ROLE_FIXED');
    await setRole(owner, project, admin.userId, 'viewer').expect(409);
    await setRole(owner, project, member.userId, 'owner').expect(400);
    await setRole(owner, project, member.userId, undefined).expect(400);
    await setRole(owner, project, 'nobody', 'viewer').expect(404);
    const stranger = await ctx.signUp('Stranger', 'stranger@veriqa.test');
    expect(
      code(
        await setRole(owner, project, stranger.userId, 'viewer').expect(404),
      ),
    ).toBe('PROJECT_MEMBER_NOT_FOUND');
    await setRole(stranger, project, member.userId, 'viewer').expect(404);
  });

  it('holds MCP tools to the role the token creator has in that project', async () => {
    const http = ctx.http;
    await http()
      .patch(`/workspaces/${owner.workspaceId}/mcp`)
      .set('Cookie', owner.cookie)
      .send({ enabled: true, permission: 'write' })
      .expect(200);
    const token = (
      (
        await http()
          .post(`/workspaces/${owner.workspaceId}/api-tokens`)
          .set('Cookie', admin.cookie)
          .send({ name: 'agent', scopes: ['mcp:write'] })
          .expect(201)
      ).body as { data: { token: string } }
    ).data.token;
    // the creator stays a member of the workspace but is only a viewer of project ONE
    await http()
      .patch(`/workspaces/${owner.workspaceId}/members/${admin.userId}`)
      .set('Cookie', owner.cookie)
      .send({ role: 'member' })
      .expect(200);
    await setRole(owner, project, admin.userId, 'viewer').expect(200);

    const create = async (key: string) => {
      const res = await http()
        .post('/mcp')
        .set('Authorization', `Bearer ${token}`)
        .set('Accept', 'application/json, text/event-stream')
        .send({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'tests',
            arguments: {
              command: 'create',
              project: key,
              title: 'From an agent',
            },
          },
        })
        .expect(200);
      return (
        res.body as {
          result: { isError?: boolean; content: { text: string }[] };
        }
      ).result;
    };

    const refused = await create('ONE');
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toContain('INSUFFICIENT_ROLE');
    expect((await create('TWO')).isError).toBeFalsy();
  });

  it('forgets project roles when someone leaves the workspace', async () => {
    await ctx
      .http()
      .delete(`/workspaces/${owner.workspaceId}/members/${viewer.userId}`)
      .set('Cookie', owner.cookie)
      .expect(204);
    await write(viewer, project).expect(404);
    const back = await ctx.db.execute(
      `select count(*)::int as n from project_members where user_id = '${viewer.userId}'`,
    );
    expect(back.rows[0]).toEqual({ n: 0 });
  });
});
