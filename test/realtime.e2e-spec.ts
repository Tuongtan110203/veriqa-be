import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { createTestApp, TEST_PASSWORD } from './test-app';

type WsMessage = {
  type: string;
  userId?: string;
  workspaceId?: string;
  domain?: string;
  projectId?: string;
};

function waitForEvent(
  messages: WsMessage[],
  predicate: (m: WsMessage) => boolean,
  timeoutMs = 3000,
): Promise<WsMessage> {
  const existing = messages.find(predicate);
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const iv = setInterval(() => {
      const hit = messages.find(predicate);
      if (hit) {
        clearInterval(iv);
        resolve(hit);
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(iv);
        reject(
          new Error(
            `Timed out waiting for WS event. Received: ${JSON.stringify(messages)}`,
          ),
        );
      }
    }, 25);
  });
}

describe('WebSocket realtime updates (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let wsBase: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    await ctx.app.listen(0);
    const server = ctx.app.getHttpServer() as Server;
    const addr = server.address() as AddressInfo;
    wsBase = `ws://127.0.0.1:${addr.port}/ws`;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await ctx.reset();
  });

  it('rejects unauthenticated upgrades and streams inbox + domain updates to workspace members', async () => {
    await expect(
      new Promise((resolve, reject) => {
        const ws = new WebSocket(wsBase);
        ws.on('open', () => {
          ws.close();
          resolve('opened');
        });
        ws.on('error', (err) => reject(err));
      }),
    ).rejects.toThrow();

    const owner = await ctx.signUp('Owner', 'owner@veriqa.test');
    const inviteRes = await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .send({ email: 'dev@veriqa.test', role: 'member' })
      .expect(201);
    const token = new URL(
      (inviteRes.body.data as { inviteUrl: string }).inviteUrl,
    ).searchParams.get('token')!;

    const joined = await ctx
      .http()
      .post('/auth/register')
      .send({
        name: 'Dev',
        email: 'dev@veriqa.test',
        password: TEST_PASSWORD,
        invitationToken: token,
      })
      .expect(201);
    const devCookie = ([] as string[])
      .concat(joined.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('veriqa_session='))!
      .split(';')[0];

    const messages: WsMessage[] = [];
    const ws = new WebSocket(wsBase, {
      headers: { Cookie: devCookie },
    });
    ws.on('message', (raw: Buffer | ArrayBuffer | Buffer[]) => {
      const text = Buffer.isBuffer(raw)
        ? raw.toString('utf8')
        : Array.isArray(raw)
          ? Buffer.concat(raw).toString('utf8')
          : Buffer.from(raw).toString('utf8');
      messages.push(JSON.parse(text) as WsMessage);
    });

    try {
      await waitForEvent(messages, (m) => m.type === 'connected');

      const projRes = await ctx
        .http()
        .post(`/workspaces/${owner.workspaceId}/projects`)
        .set('Cookie', owner.cookie)
        .send({ key: 'RT', name: 'Realtime Project' })
        .expect(201);
      const projId = (projRes.body.data as { id: string }).id;

      await waitForEvent(
        messages,
        (m) =>
          m.type === 'data.changed' &&
          m.domain === 'projects' &&
          m.projectId === projId,
      );
      await waitForEvent(
        messages,
        (m) =>
          m.type === 'inbox.updated' && m.workspaceId === owner.workspaceId,
      );

      await ctx
        .http()
        .post(`/projects/${projId}/requirements`)
        .set('Cookie', owner.cookie)
        .attach('file', Buffer.from('# Spec\nRealtime sync works.'), {
          filename: 'spec.md',
          contentType: 'text/markdown',
        })
        .field('autoAnalyze', 'false')
        .expect(201);

      await waitForEvent(
        messages,
        (m) =>
          m.type === 'data.changed' &&
          m.domain === 'requirements' &&
          m.projectId === projId,
      );
    } finally {
      ws.close();
    }
  });
});
