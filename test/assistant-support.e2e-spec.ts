import { sql } from 'drizzle-orm';
import { AssistantRagService } from '../src/modules/failure-analysis/services/assistant-rag.service';
import { totpCode, totpStep } from '../src/modules/security/totp';
import { createTestApp, TEST_PASSWORD } from './test-app';

jest.setTimeout(60_000);

/** When the assistant cannot answer, a Veriqa admin is told, joins the chat, answers and can teach it. */
describe('Assistant support by Veriqa admins (e2e)', () => {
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

  async function adminCookie(email: string) {
    const step1 = await t
      .http()
      .post('/admin/auth/login')
      .send({ email, password: TEST_PASSWORD })
      .expect(200);
    const { ticket, secret } = step1.body.data as {
      ticket: string;
      secret: string;
    };
    const done = await t
      .http()
      .post('/admin/auth/mfa')
      .send({ ticket, code: totpCode(secret, totpStep()) })
      .expect(200);
    const raw = ([] as string[]).concat(
      (done.headers['set-cookie'] as unknown as string[]) ?? [],
    );
    return raw
      .find((c) => c.startsWith('veriqa_admin_session='))!
      .split(';')[0];
  }
  const reply = (json: Record<string, unknown>) => ({
    json,
    model: 'm',
    inputTokens: 1,
    outputTokens: 1,
  });

  async function setup() {
    const owner = await t.signUp('Lan', 'lan@shop.test');
    const boss = await t.signUp('Boss', 'boss@veriqa.test');
    await t.db.execute(
      sql`update users set is_platform_admin = true where id = ${boss.userId}`,
    );
    const admin = await adminCookie('boss@veriqa.test');
    const chat = (message: string, conversationId?: string) =>
      t
        .http()
        .post(`/workspaces/${owner.workspaceId}/assistant/chat`)
        .set('Cookie', owner.cookie)
        .send({ message, ...(conversationId ? { conversationId } : {}) })
        .expect(200);
    const as = (method: 'get' | 'post' | 'delete', path: string) =>
      t.http()[method](`/admin${path}`).set('Cookie', admin);
    return { owner, admin, chat, as };
  }

  it('asks a Veriqa admin when the AI cannot answer, lets them answer, and leaves it with the experts', async () => {
    const { owner, chat, as } = await setup();
    t.mailer.sent.length = 0;

    // the AI says it does not know: the conversation waits and the admins are emailed
    t.llm.queue.push(
      reply({
        action: 'answer',
        answer: 'I asked the Veriqa team; someone will reply here.',
        unanswered: true,
      }),
    );
    const first = await chat('Can I get an invoice with our company tax code?');
    const conversationId = first.body.data.conversationId as string;
    expect(first.body.data.support).toEqual({ status: 'waiting' });
    await new Promise((r) => setTimeout(r, 100));
    const mail = t.mailer.sent.find((m) => m.to === 'boss@veriqa.test');
    expect(mail?.subject).toContain('needs an answer');
    expect(mail?.text).toContain('invoice with our company tax code');
    expect(mail?.text).toContain(`/admin/support/${conversationId}`);
    expect(t.mailer.sent.some((m) => m.to === 'lan@shop.test')).toBe(false);

    // the admin sees it waiting
    expect((await as('get', '/support/counts').expect(200)).body.data).toEqual({
      waiting: 1,
      active: 0,
      replied: 0,
    });
    const list = await as('get', '/support?status=waiting').expect(200);
    expect(list.body.data[0]).toMatchObject({
      id: conversationId,
      status: 'waiting',
      reason: 'ai_unanswered',
      userEmail: 'lan@shop.test',
    });
    // a product session never opens the support inbox
    await t
      .http()
      .get('/admin/support')
      .set('Cookie', owner.cookie)
      .expect(401);

    // the admin answers (and teaches the assistant): the person sees it in their chat and is notified
    await as('post', `/support/${conversationId}/reply`)
      .send({ message: '' })
      .expect(400);
    const answered = await as('post', `/support/${conversationId}/reply`)
      .send({
        message:
          'Yes: Settings → Billing → Invoice details takes your tax code.',
        teach: true,
      })
      .expect(200);
    expect(answered.body.data.status).toBe('active');
    const conv = await t
      .http()
      .get(
        `/workspaces/${owner.workspaceId}/assistant/conversations/${conversationId}`,
      )
      .set('Cookie', owner.cookie)
      .expect(200);
    const last = (conv.body.data.messages as unknown[]).at(-1);
    expect(last).toMatchObject({
      role: 'agent',
      authorName: 'Boss',
      content: expect.stringContaining('tax code'),
    });
    const inbox = await t
      .http()
      .get(`/workspaces/${owner.workspaceId}/inbox`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(JSON.stringify(inbox.body.data)).toContain(
      'Veriqa support answered your question',
    );

    // while the admin is there the AI stays quiet
    const calls = t.llm.calls.length;
    const quiet = await chat('Thanks! And for last month too?', conversationId);
    expect(quiet.body.data).toMatchObject({
      assistantMessage: null,
      support: { status: 'active' },
    });
    expect(t.llm.calls.length).toBe(calls);
    // ... and the admin sees that the customer wrote last
    expect((await as('get', '/support/counts').expect(200)).body.data).toEqual({
      waiting: 0,
      active: 1,
      replied: 1,
    });

    // closed: the next message asks the experts again, never the AI, and the admins are emailed again
    await as('post', `/support/${conversationId}/resolve`).expect(200);
    t.mailer.sent.length = 0;
    const back = await chat('One more thing', conversationId);
    expect(back.body.data).toMatchObject({
      assistantMessage: null,
      support: { status: 'waiting' },
    });
    expect(t.llm.calls.length).toBe(calls);
    await new Promise((r) => setTimeout(r, 100));
    expect(t.mailer.sent.map((m) => m.to)).toEqual(['boss@veriqa.test']);
    expect(t.mailer.sent[0].text).toContain('One more thing');

    // taught: the assistant finds it next time (by its words when there is no embedding API)
    const known = await as('get', '/knowledge').expect(200);
    expect(known.body.data).toHaveLength(1);
    const hits = await t.app
      .get(AssistantRagService)
      .search('invoice tax code', 3);
    expect(hits[0].source).toMatch(/^learned:/);
    expect(hits[0].content).toContain('Invoice details');
    await as('delete', `/knowledge/${known.body.data[0].id as string}`).expect(
      204,
    );
    expect(
      (await t.app.get(AssistantRagService).search('invoice tax code', 3)).some(
        (h) => h.source.startsWith('learned:'),
      ),
    ).toBe(false);
  });

  it('asks an admin when the AI fails, and keeps the conversation for the chat', async () => {
    const { owner } = await setup();
    // no scripted reply: the AI call fails
    const failed = await t
      .http()
      .post(`/workspaces/${owner.workspaceId}/assistant/chat`)
      .set('Cookie', owner.cookie)
      .send({ message: 'Why was my card charged twice?' })
      .expect(502);
    const details = (
      failed.body as {
        error: {
          code: string;
          details: { conversationId: string; support: string };
        };
      }
    ).error;
    expect(details.code).toBe('AI_FAILED');
    expect(details.details).toEqual({
      conversationId: expect.any(String),
      support: 'waiting',
    });
    const row = await t.db.execute(
      sql`select support_status, support_reason from assistant_conversations where id = ${details.details.conversationId}`,
    );
    expect(row.rows[0]).toEqual({
      support_status: 'waiting',
      support_reason: 'ai_failed',
    });
  });

  it('lets the person ask for a person, emails the admins once, and keeps others out', async () => {
    const { owner, chat } = await setup();
    t.llm.queue.push(
      reply({ action: 'answer', answer: 'Here is how to create a test case.' }),
    );
    const first = await chat('How do I create a test case?');
    const conversationId = first.body.data.conversationId as string;
    expect(first.body.data.support).toBeNull();
    t.mailer.sent.length = 0;

    const url = `/workspaces/${owner.workspaceId}/assistant/conversations/${conversationId}/human`;
    await t.http().post(url).set('Cookie', owner.cookie).expect(200);
    await t.http().post(url).set('Cookie', owner.cookie).expect(200);
    await new Promise((r) => setTimeout(r, 100));
    expect(
      t.mailer.sent.filter((m) => m.to === 'boss@veriqa.test'),
    ).toHaveLength(1);
    const row = await t.db.execute(
      sql`select channel, support_status, support_reason, support_question from assistant_conversations where id = ${conversationId}`,
    );
    expect(row.rows[0]).toMatchObject({
      channel: 'expert',
      support_status: 'waiting',
      support_reason: 'asked_for_human',
      support_question: 'How do I create a test case?',
    });

    // it is with the experts now: the AI is not asked while it waits
    const calls = t.llm.calls.length;
    const waiting = await chat('Are you there?', conversationId);
    expect(waiting.body.data.support).toEqual({ status: 'waiting' });
    expect(t.llm.calls.length).toBe(calls);
    expect(
      t.mailer.sent.filter((m) => m.to === 'boss@veriqa.test'),
    ).toHaveLength(1);

    // another member of the workspace cannot ask on someone else's conversation
    const other = await t.signUp('Other', 'other@shop.test');
    await t
      .http()
      .post(
        `/workspaces/${other.workspaceId}/assistant/conversations/${conversationId}/human`,
      )
      .set('Cookie', other.cookie)
      .expect(404);
  });

  it('opens a chat with the experts without the AI, apart from the chats with it', async () => {
    const { owner, chat, as } = await setup();
    t.llm.queue.push(reply({ action: 'answer', answer: 'Hello.' }));
    const ai = await chat('Hi');
    t.mailer.sent.length = 0;
    const calls = t.llm.calls.length;

    const send = (body: object, status = 200) =>
      t
        .http()
        .post(`/workspaces/${owner.workspaceId}/assistant/chat`)
        .set('Cookie', owner.cookie)
        .send(body)
        .expect(status);
    const first = await send({
      message: 'Can you help me with SSO?',
      channel: 'expert',
    });
    const id = first.body.data.conversationId as string;
    expect(first.body.data).toMatchObject({
      assistantMessage: null,
      support: { status: 'waiting' },
      userMessage: { content: 'Can you help me with SSO?' },
    });
    expect(t.llm.calls.length).toBe(calls);
    const jobs = await t.db.execute(
      sql`select count(*)::int as n from ai_jobs where workspace_id = ${owner.workspaceId}`,
    );
    expect(jobs.rows[0].n).toBe(1); // only the "Hi"
    await new Promise((r) => setTimeout(r, 100));
    expect(t.mailer.sent.map((m) => m.to)).toEqual(['boss@veriqa.test']);
    const waiting = await as('get', '/support?status=waiting').expect(200);
    expect(waiting.body.data[0]).toMatchObject({
      id,
      reason: 'asked_for_human',
      question: 'Can you help me with SSO?',
    });

    // each side lists its own
    const list = async (query = '') =>
      (
        await t
          .http()
          .get(
            `/workspaces/${owner.workspaceId}/assistant/conversations${query}`,
          )
          .set('Cookie', owner.cookie)
          .expect(200)
      ).body.data as { id: string; channel: string; supportStatus: string }[];
    expect(await list('?channel=expert')).toMatchObject([
      { id, channel: 'expert', supportStatus: 'waiting' },
    ]);
    expect((await list('?channel=ai')).map((c) => c.id)).toEqual([
      ai.body.data.conversationId,
    ]);
    expect(await list()).toHaveLength(2);

    // the side of a conversation cannot be changed by the message
    const more = await send({
      message: 'With Entra ID.',
      conversationId: id,
      channel: 'ai',
    });
    expect(more.body.data.assistantMessage).toBeNull();
    expect(t.llm.calls.length).toBe(calls);

    await send({ message: 'x', channel: 'boss' }, 400);
  });
});
