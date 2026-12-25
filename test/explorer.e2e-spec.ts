import { sql } from 'drizzle-orm';
import { PNG } from 'pngjs';
import { LlmError, type LlmResult } from '../src/modules/ai/llm-client';
import {
  type BrowserAction,
  type BrowserSignal,
  ExplorerBrowser,
  type ExplorerElement,
  type ExplorerOpen,
  type ExplorerPage,
} from '../src/modules/explorer/explorer-browser';
import {
  blockedWord,
  redact,
  safeUrl,
} from '../src/modules/explorer/guardrails';
import { LiveScreen } from '../src/modules/explorer/live-screens';
import { Decision } from '../src/modules/explorer/services/explorer-agent';
import { permitted } from '../src/modules/explorer/services/explorer-run.service';
import { CaptureError } from '../src/modules/visual/page-capturer';
import { createTestApp, type ErrorBody } from './test-app';

jest.setTimeout(60_000);

const png = () => {
  const img = new PNG({ width: 4, height: 4 });
  img.data.fill(200);
  return PNG.sync.write(img, { filterType: 0 });
};

const ELEMENTS: ExplorerElement[] = [
  { id: 1, role: 'textbox', name: 'Email' },
  { id: 2, role: 'password', name: 'Password' },
  { id: 3, role: 'button', name: 'Create order' },
  { id: 4, role: 'button', name: 'Delete account' },
  { id: 5, role: 'button', name: '' },
  { id: 6, role: 'link', name: 'Help', href: 'https://93.184.216.34/logout' },
];

class FakeBrowser extends ExplorerBrowser {
  opened: ExplorerOpen[] = [];
  acted: BrowserAction[] = [];
  signals: BrowserSignal[] = [];
  failWith: Error | null = null;
  closed = 0;
  /** what is being filmed right now */
  onFrame: ((jpeg: string) => void) | null = null;
  /** holds `act` until released, to look at a running exploration */
  gate: Promise<void> | null = null;

  open(input: ExplorerOpen): Promise<ExplorerPage> {
    this.opened.push(input);
    if (this.failWith) return Promise.reject(this.failWith);
    return Promise.resolve({
      observe: () =>
        Promise.resolve({
          url: 'https://93.184.216.34/orders',
          title: 'Orders',
          text: 'New order',
          elements: ELEMENTS,
          signals: this.signals.splice(0),
        }),
      shot: (element?: number) =>
        Promise.resolve({
          png: png(),
          point: element ? { x: 0.5, y: 0.25 } : null,
        }),
      act: async (action: BrowserAction) => {
        await this.gate;
        this.acted.push(action);
        return { problem: null };
      },
      cast: (onFrame: (jpeg: string) => void) => {
        this.onFrame = onFrame;
        onFrame('Zmlyc3Q=');
        return Promise.resolve(() => {
          this.onFrame = null;
          return Promise.resolve();
        });
      },
      close: () => {
        this.closed++;
        return Promise.resolve();
      },
    });
  }
}

const browser = new FakeBrowser();

type Turn = {
  done?: boolean;
  actions?: {
    type: string;
    element?: number;
    value?: string;
    url?: string;
  }[];
  findings?: object[];
  testCases?: object[];
};
const reply = (turn: Turn): LlmResult => ({
  json: {
    done: turn.done ?? false,
    summary: 'Looked at the order form.',
    actions: (turn.actions ?? []).map((a) => ({
      element: 0,
      value: '',
      url: '',
      ...a,
    })),
    findings: turn.findings ?? [],
    testCases: turn.testCases ?? [],
  },
  model: 'claude-opus-5-5',
  inputTokens: 100,
  outputTokens: 20,
});

const FINDING = {
  severity: 'high',
  kind: 'bug',
  title: 'Empty order is accepted',
  evidence: 'The form saved with no product.',
};
const CASE = {
  title: 'Create an order with no product',
  preconditions: 'Signed in',
  priority: 'high',
  steps: [{ action: 'Press Create order', expected: 'An error is shown' }],
};

type Detail = {
  id: string;
  status: string;
  stopReason: string | null;
  error: string | null;
  summary: string | null;
  signedIn: boolean;
  steps: {
    id: string;
    seq: number;
    action: string;
    outcome: string | null;
    x: number | null;
    hasScreenshot: boolean;
  }[];
  findings: {
    id: string;
    title: string;
    fromAi: boolean;
    bugId: string | null;
    dismissedAt: string | null;
  }[];
  cases: { id: string; title: string; testCaseId: string | null }[];
};

describe('AI Explorer (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    t = await createTestApp((b) =>
      b.overrideProvider(ExplorerBrowser).useValue(browser),
    );
  });
  afterAll(async () => {
    await t.app.close();
  });
  beforeEach(async () => {
    await t.reset();
    browser.opened.length = 0;
    browser.acted.length = 0;
    browser.signals.length = 0;
    browser.failWith = null;
    browser.gate = null;
    browser.onFrame = null;
  });

  async function setup() {
    const owner = await t.signUp('Owner', 'owner@veriqa.test');
    const project = await t
      .http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'SHOP', name: 'Shop' })
      .expect(201);
    const projectId = project.body.data.id as string;
    return { owner, projectId, url: `/projects/${projectId}/explorer` };
  }
  type Ctx = Awaited<ReturnType<typeof setup>>;

  const start = (c: Ctx, body: object = {}) =>
    t
      .http()
      .post(c.url)
      .set('Cookie', c.owner.cookie)
      .send({ url: 'https://93.184.216.34/orders', ...body });

  async function finished(c: Ctx, id: string): Promise<Detail> {
    for (let i = 0; i < 200; i++) {
      const res = await t
        .http()
        .get(`${c.url}/${id}`)
        .set('Cookie', c.owner.cookie)
        .expect(200);
      const detail = res.body.data as Detail;
      if (detail.status !== 'running') return detail;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('the exploration did not end');
  }

  async function explore(c: Ctx, body: object = {}) {
    const res = await start(c, body);
    expect(res.status).toBe(201);
    return finished(c, res.body.data.id as string);
  }

  /** A run with one measured error, one AI finding, one proposed case and refused actions. */
  async function fullRun(c: Ctx, body: object = {}) {
    browser.signals.push({
      kind: 'console_error',
      severity: 'medium',
      title: 'Console error: boom',
      page: 'https://93.184.216.34/orders',
      evidence: 'boom',
    });
    t.llm.queue.push(
      reply({
        actions: [
          { type: 'fill', element: 1, value: 'a@b.test' },
          { type: 'fill', element: 2, value: 'secret-typed-by-ai' },
          { type: 'click', element: 3 },
        ],
        findings: [FINDING],
      }),
      reply({ actions: [{ type: 'click', element: 4 }], findings: [FINDING] }),
      reply({ actions: [{ type: 'click', element: 5 }] }),
      reply({ actions: [{ type: 'goto', url: 'https://evil.test/x' }] }),
      reply({ actions: [{ type: 'click', element: 6 }] }),
      reply({ done: true, testCases: [CASE, CASE] }),
    );
    return explore(c, body);
  }

  it('explores, refuses dangerous actions and keeps what it found', async () => {
    const c = await setup();
    const d = await fullRun(c, {
      login: { username: 'qa@shop.test', password: 'Very-Secret-1' },
    });

    expect(d).toMatchObject({
      status: 'succeeded',
      stopReason: 'done',
      error: null,
      summary: 'Looked at the order form.',
      signedIn: true,
    });
    // only the harmless actions reached the browser
    expect(browser.acted.map((a) => a.type)).toEqual(['fill', 'fill', 'click']);
    const outcomes = d.steps.map((s) => s.outcome).filter(Boolean);
    expect(outcomes).toEqual([
      'Blocked: the explorer never uses "delete".',
      'Blocked: this control has no name, so it cannot be checked.',
      'Blocked: that address is outside this website.',
      'Blocked: the explorer never uses "logout".',
    ]);
    expect(d.steps.every((s) => s.hasScreenshot)).toBe(true);
    expect(d.steps.map((s) => s.action)).toContain(
      'Typed "••••" into "Password"',
    );
    // the same problem told twice is kept once
    expect(d.findings.map((f) => [f.title, f.fromAi])).toEqual([
      ['Empty order is accepted', true],
      ['Console error: boom', false],
    ]);
    expect(d.cases).toHaveLength(1);
    // later turns are told what was already reported, so it is not reworded and reported again
    expect(t.llm.calls[1].user).toContain('empty order is accepted');
    expect(browser.closed).toBeGreaterThan(0);

    // signed in with the password, which went nowhere else
    expect(browser.opened[0].login).toEqual({
      url: 'https://93.184.216.34/orders',
      username: 'qa@shop.test',
      password: 'Very-Secret-1',
    });
    expect(JSON.stringify(t.llm.calls)).not.toContain('Very-Secret-1');
    const stored = await t.db.execute(
      sql`select (select count(*) from ai_jobs where input::text like '%Very-Secret%' or output::text like '%Very-Secret%')::int as jobs, (select count(*) from explorer_sessions e where row_to_json(e)::text like '%Very-Secret%')::int as sessions`,
    );
    expect(stored.rows[0]).toEqual({ jobs: 0, sessions: 0 });
    const job = await t.db.execute(
      sql`select status, kind, input_tokens from ai_jobs where kind = 'explorer'`,
    );
    expect(job.rows[0]).toMatchObject({
      status: 'succeeded',
      input_tokens: 600,
    });

    const image = await t
      .http()
      .get(`${c.url}/${d.id}/steps/${d.steps[0].id}/image`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(image.headers['content-type']).toBe('image/png');

    const list = await t
      .http()
      .get(c.url)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(list.body.data).toMatchObject([
      { id: d.id, findings: 2, startedBy: 'Owner' },
    ]);
  });

  it('turns findings into bugs and proposals into draft test cases, once', async () => {
    const c = await setup();
    const d = await fullRun(c);
    const at = `${c.url}/${d.id}`;
    const cookie = c.owner.cookie;
    const [finding, other] = d.findings;

    const reported = await t
      .http()
      .post(`${at}/findings/${finding.id}/bug`)
      .set('Cookie', cookie)
      .expect(201);
    const bugId = (reported.body.data as Detail).findings[0].bugId!;
    const bug = await t
      .http()
      .get(`/projects/${c.projectId}/bugs/${bugId}`)
      .set('Cookie', cookie)
      .expect(200);
    expect(bug.body.data).toMatchObject({
      title: 'Empty order is accepted',
      severity: 'high',
      actualResult: 'The form saved with no product.',
    });
    // the way there, without the notes about what was noticed
    expect(bug.body.data.stepsToReproduce).toBe(
      '1. Opened https://93.184.216.34/orders',
    );
    expect(bug.body.data.attachments).toMatchObject([
      { name: 'explorer-screen.png' },
    ]);
    const again = await t
      .http()
      .post(`${at}/findings/${finding.id}/bug`)
      .set('Cookie', cookie)
      .expect(409);
    expect((again.body as ErrorBody).error.code).toBe(
      'EXPLORER_ALREADY_REPORTED',
    );

    const dismissed = await t
      .http()
      .post(`${at}/findings/${other.id}/dismiss`)
      .set('Cookie', cookie)
      .expect(200);
    expect(
      (dismissed.body.data as Detail).findings[1].dismissedAt,
    ).toBeTruthy();
    const restored = await t
      .http()
      .post(`${at}/findings/${other.id}/restore`)
      .set('Cookie', cookie)
      .expect(200);
    expect((restored.body.data as Detail).findings[1].dismissedAt).toBeNull();

    const added = await t
      .http()
      .post(`${at}/cases/${d.cases[0].id}/accept`)
      .set('Cookie', cookie)
      .expect(201);
    const testCaseId = (added.body.data as Detail).cases[0].testCaseId!;
    const testCase = await t
      .http()
      .get(`/projects/${c.projectId}/test-cases/${testCaseId}`)
      .set('Cookie', cookie)
      .expect(200);
    expect(testCase.body.data).toMatchObject({
      title: CASE.title,
      status: 'draft',
      priority: 'high',
      tags: ['ai-explorer'],
    });
    await t
      .http()
      .post(`${at}/cases/${d.cases[0].id}/accept`)
      .set('Cookie', cookie)
      .expect(409);

    // ids of another exploration do not work here
    t.llm.queue.push(reply({ done: true }));
    const second = await explore(c);
    await t
      .http()
      .post(`${c.url}/${second.id}/findings/${finding.id}/dismiss`)
      .set('Cookie', cookie)
      .expect(404);
    await t
      .http()
      .post(`${c.url}/${second.id}/cases/${d.cases[0].id}/accept`)
      .set('Cookie', cookie)
      .expect(404);
    await t
      .http()
      .get(`${c.url}/${second.id}/steps/${d.steps[0].id}/image`)
      .set('Cookie', cookie)
      .expect(404);
  });

  it('stops at the step limit, on request, and keeps the findings when the AI fails', async () => {
    const c = await setup();
    const click = () =>
      reply({ actions: [{ type: 'click', element: 3 }], findings: [FINDING] });
    t.llm.fallback = click;
    const limited = await explore(c, { maxSteps: 3 });
    expect(limited).toMatchObject({
      status: 'succeeded',
      stopReason: 'max_steps',
    });
    expect(browser.acted).toHaveLength(3);

    let release = () => {};
    browser.gate = new Promise<void>((r) => (release = r));
    const running = await start(c).expect(201);
    const id = running.body.data.id as string;
    const busy = await start(c).expect(409);
    expect((busy.body as ErrorBody).error.code).toBe('EXPLORER_BUSY');
    await t
      .http()
      .delete(`${c.url}/${id}`)
      .set('Cookie', c.owner.cookie)
      .expect(409);
    await t
      .http()
      .post(`${c.url}/${id}/stop`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    release();
    expect(await finished(c, id)).toMatchObject({
      status: 'cancelled',
      stopReason: 'stopped',
    });
    const late = await t
      .http()
      .post(`${c.url}/${id}/stop`)
      .set('Cookie', c.owner.cookie)
      .expect(409);
    expect((late.body as ErrorBody).error.code).toBe('EXPLORER_NOT_RUNNING');
    await t
      .http()
      .delete(`${c.url}/${id}`)
      .set('Cookie', c.owner.cookie)
      .expect(204);
    await t
      .http()
      .get(`${c.url}/${id}`)
      .set('Cookie', c.owner.cookie)
      .expect(404);

    browser.gate = null;
    t.llm.fallback = null;
    t.llm.queue.push(click(), new LlmError('The key has used up its quota.'));
    const failed = await explore(c);
    expect(failed).toMatchObject({
      status: 'failed',
      error: 'The key has used up its quota.',
    });
    expect(failed.findings).toHaveLength(1);

    browser.failWith = new CaptureError('Sign-in failed: wrong password.');
    expect(await explore(c)).toMatchObject({
      status: 'failed',
      error: 'Sign-in failed: wrong password.',
      steps: [],
    });
  });

  it('asks again when the AI answers in the wrong shape, and gives up after three times', async () => {
    const c = await setup();
    const bad = { ...reply({}), json: { summary: 'Looking around.' } };
    const click = reply({ actions: [{ type: 'click', element: 3 }] });
    t.llm.queue.push(bad, bad, click, bad, reply({ done: true }));
    expect(await explore(c)).toMatchObject({
      status: 'succeeded',
      stopReason: 'done',
      error: null,
    });
    expect(browser.acted).toHaveLength(1);
    expect(t.llm.queue).toHaveLength(0);
    // the same question would get the same answer
    const asked = t.llm.calls.slice(-5).map((r) => /not usable/.test(r.user));
    expect(asked).toEqual([false, true, true, false, true]);

    t.llm.queue.push(bad, bad, bad, reply({ done: true }));
    const failed = await explore(c);
    expect(failed.status).toBe('failed');
    expect(failed.error).toContain('expected shape (done)');
    expect(t.llm.queue).toHaveLength(1);
    t.llm.queue.length = 0;

    // other errors (quota, network) are not asked again
    t.llm.queue.push(new LlmError('No quota.'), reply({ done: true }));
    expect((await explore(c)).error).toBe('No quota.');
    expect(t.llm.queue).toHaveLength(1);
  });

  it('uses what fits of a reply that does not keep to the schema', () => {
    const click = { type: 'click', element: 3 };
    const read = (json: unknown) => Decision.safeParse(json);
    expect(read({ actions: [click] }).data).toMatchObject({
      done: false,
      actions: [{ ...click, value: '', url: '' }],
      findings: [],
    });
    expect(
      read({
        done: false,
        actions: [{ type: 'hover', element: 1 }, click],
        findings: [{ ...FINDING, severity: 'blocker' }, FINDING],
        testCases: [{ title: 'No priority' }, CASE],
      }).data,
    ).toMatchObject({
      actions: [click],
      findings: [FINDING],
      testCases: [CASE],
    });
    // the next action alone, as Qwen answers now and then
    expect(read(click).data).toMatchObject({ done: false, actions: [click] });
    // it ends only when the AI says so
    expect(read({ done: true, actions: [{ type: 'none' }] }).success).toBe(
      true,
    );
    expect(read({ done: false, actions: [] }).success).toBe(true);
    for (const lost of [
      {},
      { actions: [] },
      { done: false, actions: [{ type: 'none' }] },
      { done: 'no', actions: [click] },
      { type: 'none' },
      [],
      null,
    ])
      expect(read(lost).success).toBe(false);
  });

  it('shows the browser live to people who watch', async () => {
    const c = await setup();
    let letGo!: () => void;
    browser.gate = new Promise((r) => (letGo = r));
    t.llm.queue.push(
      reply({ actions: [{ type: 'click', element: 3 }] }),
      reply({ done: true }),
    );
    const id = (await start(c).expect(201)).body.data.id as string;
    type View = {
      seq: number;
      frame: string | null;
      url: string | null;
      activity: { phase: string; label: string; point: object | null };
    };
    const live = async (after?: number) => {
      const res = await t
        .http()
        .get(`${c.url}/${id}/live`)
        .query(after === undefined ? {} : { after })
        .set('Cookie', c.owner.cookie)
        .expect(200);
      return res.body.data as View;
    };
    // nobody watched so far: the browser is not filmed
    for (let i = 0; i < 100 && !t.llm.calls.length; i++)
      await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 200));
    expect(browser.onFrame).toBeNull();

    let view = await live();
    let frame = view.frame;
    for (let i = 0; i < 20 && !frame; i++) {
      view = await live(view.seq);
      frame = view.frame;
    }
    expect(frame).toBe('Zmlyc3Q=');
    expect(view.url).toBe('https://93.184.216.34/orders');
    expect(view.activity).toEqual({
      phase: 'acting',
      label: 'Clicked "Create order"',
      point: { x: 0.5, y: 0.25 },
    });

    // waits until the screen changes, then answers with the new picture
    const waiting = live(view.seq).then((v) => v);
    await new Promise((r) => setTimeout(r, 150));
    browser.onFrame!('c2Vjb25k');
    const next = await waiting;
    expect(next.frame).toBe('c2Vjb25k');
    expect(next.seq).toBeGreaterThan(view.seq);

    for (const after of ['-1', 'x', '1.5'])
      await t
        .http()
        .get(`${c.url}/${id}/live?after=${after}`)
        .set('Cookie', c.owner.cookie)
        .expect(400);
    const eve = await t.signUp('Eve', 'eve@veriqa.test');
    await t
      .http()
      .get(`${c.url}/${id}/live`)
      .set('Cookie', eve.cookie)
      .expect(404);

    letGo();
    await finished(c, id);
    await new Promise((r) => setTimeout(r, 100));
    expect(browser.onFrame).toBeNull();
    const over = await t
      .http()
      .get(`${c.url}/${id}/live`)
      .set('Cookie', c.owner.cookie)
      .expect(409);
    expect((over.body as ErrorBody).error.code).toBe('EXPLORER_NOT_RUNNING');
  });

  it('films only while someone watches', async () => {
    const screen = new LiveScreen(60);
    let filming = 0;
    const source = () => {
      filming++;
      return Promise.resolve(() => {
        filming--;
        return Promise.resolve();
      });
    };
    screen.attach(source);
    expect(filming).toBe(0);
    screen.say('thinking');
    const first = await screen.next(0);
    expect(first.activity.phase).toBe('thinking');
    expect(filming).toBe(1);
    // nothing new: answers after the wait, without a picture
    expect(await screen.next(first.seq, 20)).toEqual({ ...first, frame: null });
    await new Promise((r) => setTimeout(r, 120));
    expect(filming).toBe(0);
    // a viewer comes back, with a number from another exploration
    await screen.next(999, 20);
    expect(filming).toBe(1);
    // ending lets go of who still waits
    const waiting = screen.next(first.seq, 5_000);
    await screen.close();
    await waiting;
    expect(filming).toBe(0);
    // a browser that cannot be filmed does not stop the exploration
    const broken = new LiveScreen(60);
    broken.say('thinking');
    broken.attach(() => Promise.reject(new Error('no screencast')));
    expect((await broken.next(0)).frame).toBeNull();
    await broken.close();
  });

  it('lets members explore, viewers read, and nobody else in', async () => {
    const c = await setup();
    t.llm.queue.push(reply({ done: true }));
    const d = await explore(c);

    const viewer = await t.signUp('Vera', 'vera@veriqa.test');
    await t.db.execute(
      sql`insert into workspace_members (workspace_id, user_id, role) values (${c.owner.workspaceId}, ${viewer.userId}, 'viewer')`,
    );
    await t.http().get(c.url).set('Cookie', viewer.cookie).expect(200);
    await t
      .http()
      .post(c.url)
      .set('Cookie', viewer.cookie)
      .send({ url: 'https://93.184.216.34' })
      .expect(403);
    await t
      .http()
      .delete(`${c.url}/${d.id}`)
      .set('Cookie', viewer.cookie)
      .expect(403);

    const member = await t.signUp('Mo', 'mo@veriqa.test');
    await t.db.execute(
      sql`insert into workspace_members (workspace_id, user_id, role) values (${c.owner.workspaceId}, ${member.userId}, 'member')`,
    );
    const notTheirs = await t
      .http()
      .delete(`${c.url}/${d.id}`)
      .set('Cookie', member.cookie)
      .expect(403);
    expect((notTheirs.body as ErrorBody).error.code).toBe(
      'EXPLORER_DELETE_NOT_ALLOWED',
    );

    const stranger = await t.signUp('Sam', 'sam@veriqa.test');
    await t.http().get(c.url).set('Cookie', stranger.cookie).expect(404);
    await t
      .http()
      .get(`${c.url}/${d.id}`)
      .set('Cookie', stranger.cookie)
      .expect(404);
    await t.http().get(c.url).expect(401);
    await t
      .http()
      .get(`${c.url}/not-a-uuid`)
      .set('Cookie', c.owner.cookie)
      .expect(404);

    for (const bad of [
      { url: 'file:///etc/passwd' },
      { url: '93.184.216.34' },
      { maxSteps: 2 },
      { maxSteps: 41 },
      { minutes: 16 },
      { goal: 'x'.repeat(1001) },
      { login: { username: 'a' } },
      { blockedWords: ['x'] },
      { unknown: true },
    ]) {
      const res = await start(c, bad).expect(400);
      expect((res.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
    }
    // the server must not be pointed at itself, neither directly nor through the sign-in page
    for (const bad of [
      { url: 'http://127.0.0.1:4000' },
      { url: 'http://169.254.169.254/latest' },
      { login: { url: 'http://10.0.0.1', username: 'a', password: 'b' } },
    ]) {
      const res = await start(c, bad).expect(400);
      expect((res.body as ErrorBody).error.code).toBe(
        'EXPLORER_URL_NOT_ALLOWED',
      );
    }
    const creds = await start(c, { url: 'https://me:pw@93.184.216.34' }).expect(
      400,
    );
    expect((creds.body as ErrorBody).error.code).toBe(
      'EXPLORER_URL_NOT_ALLOWED',
    );
  });

  it('pages the list, newest first, and refuses a bad page', async () => {
    const c = await setup();
    await t.db.execute(sql`
      insert into explorer_sessions (project_id, target_url, max_steps, time_budget_s, status, started_by, created_at)
      select ${c.projectId}, 'https://93.184.216.34/' || g, 10, 60, 'succeeded', ${c.owner.userId}, now() - make_interval(mins => g)
      from generate_series(1, 12) g`);
    const list = (query: string) =>
      t.http().get(`${c.url}${query}`).set('Cookie', c.owner.cookie);
    type Row = { id: string; targetUrl: string };

    const first = await list('?page=1&pageSize=10').expect(200);
    const last = await list('?page=2&pageSize=10').expect(200);
    const beyond = await list('?page=3&pageSize=10').expect(200);
    expect(first.body.meta).toMatchObject({ page: 1, pageSize: 10, total: 12 });
    expect((first.body.data as Row[])[0].targetUrl).toMatch(/\/1$/);
    const ids = [first, last].flatMap((r) =>
      (r.body.data as Row[]).map((x) => x.id),
    );
    expect([first, last].map((r) => (r.body.data as Row[]).length)).toEqual([
      10, 2,
    ]);
    expect(new Set(ids).size).toBe(12);
    expect(beyond.body.data).toEqual([]);
    expect(beyond.body.meta.total).toBe(12);

    for (const bad of ['?page=0', '?page=x', '?pageSize=0', '?pageSize=1000'])
      await list(bad).expect(400);
  });

  it('guards: blocked words are whole words, secrets leave addresses', () => {
    expect(blockedWord('Delete account')).toBe('delete');
    expect(blockedWord('Xóa sản phẩm')).toBe('xóa');
    expect(blockedWord('Thanh toán ngay')).toBe('thanh toán');
    expect(blockedWord('Payments history')).toBeNull();
    expect(blockedWord('Create order')).toBeNull();
    expect(blockedWord('Send invite', ['send invite'])).toBe('send invite');
    expect(safeUrl('https://a.test/r?token=abc#x')).toBe('https://a.test/r?…');
    expect(redact('GET https://a.test/r?token=abc failed')).toBe(
      'GET https://a.test/r?… failed',
    );
    const here = 'https://a.test/x';
    expect(
      permitted(
        { type: 'goto', element: 0, value: '', url: '/account/delete' },
        undefined,
        here,
        [],
      ),
    ).toHaveProperty('refusal');
    expect(
      permitted(
        { type: 'goto', element: 0, value: '', url: '/orders' },
        undefined,
        here,
        [],
      ),
    ).toEqual({ type: 'goto', url: 'https://a.test/orders' });
    expect(
      permitted(
        { type: 'click', element: 9, value: '', url: '' },
        undefined,
        here,
        [],
      ),
    ).toHaveProperty('refusal');
  });
});
