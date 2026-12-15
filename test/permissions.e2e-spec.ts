import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import { createTestApp } from './test-app';

jest.setTimeout(120_000);

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** Writes a viewer may make: their own things only. Anything added here needs a reason. */
const VIEWER_MAY = [
  'put /projects/{projectId}/star', // their own favourite
  'delete /projects/{projectId}/star',
  'post /workspaces/{workspaceId}/inbox/read', // their own notifications
  'put /workspaces/{workspaceId}/inbox/preferences',
  'delete /workspaces/{workspaceId}/members/{userId}', // leaving (the service refuses other targets)
];
/** Not workspace-role routes: they need a signed-in user or their own credential. */
const NOT_ROLE_BASED =
  /^\w+ \/(auth|me|ingest|mcp|health|webhooks|public)\b|invitations\/(check|accept)$|\/oauth\/|^(get|post) \/workspaces$/;

describe('Permissions of every route (e2e)', () => {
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

  function routes() {
    const doc = SwaggerModule.createDocument(
      t.app,
      new DocumentBuilder().build(),
    );
    return Object.entries(doc.paths).flatMap(([path, operations]) =>
      Object.keys(operations).map((method) => ({
        method: method as Method,
        path,
        name: `${method} ${path}`,
      })),
    );
  }

  async function setup() {
    const owner = await t.signUp('Owner', 'owner@veriqa.test');
    const project = await t
      .http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'PERM', name: 'Permissions' })
      .expect(201);
    const viewer = await t.signUp('Vera', 'vera@veriqa.test');
    await t.db.execute(
      sql`insert into workspace_members (workspace_id, user_id, role) values (${owner.workspaceId}, ${viewer.userId}, 'viewer')`,
    );
    const stranger = await t.signUp('Sam', 'sam@veriqa.test');
    return {
      owner,
      viewer,
      stranger,
      projectId: project.body.data.id as string,
    };
  }
  type Ctx = Awaited<ReturnType<typeof setup>>;

  /** Guards run before validation, so made-up ids and an empty body are enough. */
  const url = (c: Ctx, path: string) =>
    path
      .replace('{workspaceId}', c.owner.workspaceId)
      .replace('{projectId}', c.projectId)
      .replace(/\{\w+\}/g, '00000000-0000-7000-8000-000000000000');

  async function call(
    c: Ctx,
    r: { method: Method; path: string },
    cookie?: string,
  ) {
    const req = t.http()[r.method](url(c, r.path));
    if (cookie) void req.set('Cookie', cookie);
    return (await req).status;
  }

  const scoped = () =>
    routes().filter(
      (r) =>
        /^\/(projects|workspaces)\/\{/.test(r.path) &&
        !NOT_ROLE_BASED.test(r.name),
    );

  it('refuses every write by a viewer, except on their own things', async () => {
    const c = await setup();
    const writes = scoped().filter((r) => r.method !== 'get');
    expect(writes.length).toBeGreaterThan(100);

    const open: string[] = [];
    for (const r of writes) {
      if (VIEWER_MAY.includes(r.name)) continue;
      const status = await call(c, r, c.viewer.cookie);
      if (status !== 403) open.push(`${r.name} → ${status}`);
    }
    expect(open).toEqual([]);
  });

  it('shows nothing of a workspace to an outsider, and nothing to nobody', async () => {
    const c = await setup();
    const leaks: string[] = [];
    for (const r of scoped()) {
      const stranger = await call(c, r, c.stranger.cookie);
      if (stranger !== 404) leaks.push(`outsider ${r.name} → ${stranger}`);
      const anonymous = await call(c, r);
      if (anonymous !== 401) leaks.push(`anonymous ${r.name} → ${anonymous}`);
    }
    expect(leaks).toEqual([]);
  });
});
