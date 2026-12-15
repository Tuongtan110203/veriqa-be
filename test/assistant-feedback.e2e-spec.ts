import {
  createTestApp,
  type ErrorBody,
  TEST_PASSWORD,
  sessionCookie,
} from './test-app';

type Rating = {
  rating: string;
  question: string;
  answer: string;
  askedBy: string;
};
type Listing = {
  data: Rating[];
  meta: { total: number; up: number; down: number; pageSize: number };
};

describe('assistant feedback listing (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let owner: { cookie: string; workspaceId: string };
  let memberCookie: string;
  let url: string;

  const ask = async (
    cookie: string,
    message: string,
    rating: string | null,
  ) => {
    ctx.llm.queue.push({
      json: { answer: `answer to ${message}` },
      model: 'gemini-3-flash-preview',
      inputTokens: 1,
      outputTokens: 1,
    });
    const chat = await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/assistant/chat`)
      .set('Cookie', cookie)
      .send({ message })
      .expect(200);
    const id = (chat.body as { data: { assistantMessage: { id: string } } })
      .data.assistantMessage.id;
    await ctx
      .http()
      .put(`/workspaces/${owner.workspaceId}/assistant/messages/${id}/feedback`)
      .set('Cookie', cookie)
      .send({ rating })
      .expect(200);
  };

  const list = async (query = '') =>
    (
      await ctx
        .http()
        .get(url + query)
        .set('Cookie', owner.cookie)
        .expect(200)
    ).body as Listing;

  beforeAll(async () => {
    ctx = await createTestApp();
    await ctx.reset();
    owner = await ctx.signUp('Owner', 'owner@veriqa.test');
    url = `/workspaces/${owner.workspaceId}/assistant/feedback`;
    await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .send({ email: 'mem@veriqa.test', role: 'member' })
      .expect(201);
    const joined = await ctx
      .http()
      .post('/auth/register')
      .send({
        name: 'Mem',
        email: 'mem@veriqa.test',
        password: TEST_PASSWORD,
        invitationToken: ctx.mailer.lastLinkToken('mem@veriqa.test'),
      })
      .expect(201);
    memberCookie = sessionCookie(joined);
    await ask(memberCookie, 'first', 'up');
    await ask(owner.cookie, 'second', 'down');
    await ask(memberCookie, 'never rated', null);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('lists rated answers of the whole workspace, newest first, with totals', async () => {
    const res = await list();
    expect(res.meta).toMatchObject({ total: 2, up: 1, down: 1 });
    expect(res.data.map((r) => [r.rating, r.question, r.askedBy])).toEqual([
      ['down', 'second', 'Owner'],
      ['up', 'first', 'Mem'],
    ]);
    expect(res.data[0].answer).toBe('answer to second');
  });

  it('filters by rating and pages, keeping the totals for everything', async () => {
    expect((await list('?rating=up')).data).toHaveLength(1);
    const page = await list('?pageSize=1&page=2');
    expect(page.data.map((r) => r.question)).toEqual(['first']);
    expect(page.meta).toMatchObject({ total: 2, up: 1, down: 1 });
    expect((await list('?page=9')).data).toEqual([]);
  });

  it.each(['?rating=meh', '?page=0', '?pageSize=51'])(
    'rejects %s',
    async (query) => {
      await ctx
        .http()
        .get(url + query)
        .set('Cookie', owner.cookie)
        .expect(400);
    },
  );

  it('answers 502 AI_FAILED when the model fails', async () => {
    const res = await ctx
      .http()
      .post(`/workspaces/${owner.workspaceId}/assistant/chat`)
      .set('Cookie', owner.cookie)
      .send({ message: 'no reply scripted' })
      .expect(502);
    expect((res.body as ErrorBody).error.code).toBe('AI_FAILED');
  });

  it('is for admins of that workspace only', async () => {
    const res = await ctx
      .http()
      .get(url)
      .set('Cookie', memberCookie)
      .expect(403);
    expect((res.body as ErrorBody).error.code).toBe('INSUFFICIENT_ROLE');
    const other = await ctx.signUp('Other', 'other@veriqa.test');
    await ctx.http().get(url).set('Cookie', other.cookie).expect(404);
    await ctx.http().get(url).expect(401);
  });
});
