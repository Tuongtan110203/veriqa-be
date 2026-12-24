import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import { REQUIRED_ROLE } from '../src/modules/workspaces/roles';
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
  'post /projects/{projectId}/test-cases/export', // a read: the filters are sent as a body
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
    const member = await t.signUp('Mai', 'mai@veriqa.test');
    const admin = await t.signUp('Anh', 'anh@veriqa.test');
    await t.db.execute(
      sql`insert into workspace_members (workspace_id, user_id, role) values (${owner.workspaceId}, ${member.userId}, 'member'), (${owner.workspaceId}, ${admin.userId}, 'admin')`,
    );
    const stranger = await t.signUp('Sam', 'sam@veriqa.test');
    return {
      owner,
      viewer,
      member,
      admin,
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
  /** The lowest role each route asks for (@RequireRole on the method or its controller). */
  function requiredRoles() {
    const out = new Map<string, string>();
    for (const mod of t.app.get(ModulesContainer).values())
      for (const wrapper of mod.controllers.values()) {
        const cls = wrapper.metatype as
          (new (...a: unknown[]) => object) | null;
        if (!cls) continue;
        const base = String(Reflect.getMetadata(PATH_METADATA, cls) ?? '');
        const classRole = Reflect.getMetadata(REQUIRED_ROLE, cls) as
          string | undefined;
        const proto = cls.prototype as Record<string, unknown>;
        for (const key of Object.getOwnPropertyNames(proto)) {
          const fn = proto[key];
          if (key === 'constructor' || typeof fn !== 'function') continue;
          const sub = Reflect.getMetadata(PATH_METADATA, fn) as
            string | undefined;
          if (sub === undefined) continue;
          const method =
            RequestMethod[
              Reflect.getMetadata(METHOD_METADATA, fn) as RequestMethod
            ].toLowerCase();
          const role =
            (Reflect.getMetadata(REQUIRED_ROLE, fn) as string | undefined) ??
            classRole;
          const path = (
            '/' + [base, sub].filter((x) => x && x !== '/').join('/')
          )
            .replace(/:(\w+)/g, '{$1}')
            .replace(/\/+/g, '/');
          if (role) out.set(`${method} ${path}`, role);
        }
      }
    return out;
  }

  it('refuses every admin route to a member and every owner route to an admin', async () => {
    const c = await setup();
    const roles = requiredRoles();
    const names = new Set(scoped().map((r) => r.name));
    const adminRoutes = [...roles].filter(
      ([name, role]) =>
        names.has(name) && (role === 'admin' || role === 'owner'),
    );
    expect(adminRoutes.length).toBeGreaterThan(30);

    const open: string[] = [];
    for (const [name, role] of adminRoutes) {
      const [method, path] = name.split(' ') as [Method, string];
      const member = await call(c, { method, path }, c.member.cookie);
      if (member !== 403) open.push(`member ${name} → ${member}`);
      if (role === 'owner') {
        const admin = await call(c, { method, path }, c.admin.cookie);
        if (admin !== 403) open.push(`admin ${name} → ${admin}`);
      }
    }
    expect(open).toEqual([]);
  });
});
