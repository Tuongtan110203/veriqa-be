import { sql } from 'drizzle-orm';
import { PNG } from 'pngjs';
import {
  CaptureError,
  type CaptureJob,
  type CaptureOutcome,
  CaptureTimeout,
  PageCapturer,
} from '../src/modules/visual/page-capturer';
import { VisualScheduleService } from '../src/modules/visual/services/visual-schedule.service';
import {
  assertAllowedUrl,
  isPrivateAddress,
  UrlNotAllowed,
} from '../src/modules/visual/url-guard';
import {
  createTestApp,
  type ErrorBody,
  sessionCookie,
  TEST_PASSWORD,
} from './test-app';

jest.setTimeout(60_000);

function png(
  width: number,
  height: number,
  black: [number, number, number, number][] = [],
) {
  const img = new PNG({ width, height });
  img.data.fill(255);
  for (const [bx, by, bw, bh] of black)
    for (let y = by; y < by + bh; y++)
      for (let x = bx; x < bx + bw; x++)
        img.data.set([0, 0, 0, 255], (y * width + x) * 4);
  return PNG.sync.write(img, { filterType: 0 });
}

const BLANK = png(400, 300);

/** A browser that is not there: pages come from `pages`, and a job can be held back or made to fail. */
class FakeBrowser extends PageCapturer {
  readonly jobs: CaptureJob[] = [];
  pages = new Map<string, Buffer>();
  failPages = new Set<string>();
  loginError: string | null = null;
  gate: Promise<void> | null = null;
  /** Runs before the pages of the n-th job are captured; may report pages itself and throw. */
  before: ((n: number, job: CaptureJob) => Promise<void> | void) | null = null;
  /** jobs (by number) that run out of time after this many pages */
  timeoutAfter = new Map<number, number>();
  open = 0;
  mostOpen = 0;

  async capture(job: CaptureJob, onShot: (o: CaptureOutcome) => Promise<void>) {
    const n = this.jobs.push(job);
    this.mostOpen = Math.max(this.mostOpen, ++this.open);
    try {
      await this.gate;
      await this.before?.(n, job);
      if (this.loginError && job.login) throw new CaptureError(this.loginError);
      const limit = this.timeoutAfter.get(n) ?? Infinity;
      await this.shoot(job, limit, onShot);
    } finally {
      this.open--;
    }
  }

  private async shoot(
    job: CaptureJob,
    limit: number,
    onShot: (o: CaptureOutcome) => Promise<void>,
  ) {
    for (const [i, target] of job.targets.entries()) {
      if (i >= limit) throw new CaptureTimeout();
      await onShot(
        this.failPages.has(target.name)
          ? { target, error: 'The page did not load.' }
          : { target, png: this.pages.get(target.name) ?? BLANK },
      );
    }
  }
}

describe('Visual site checks (e2e)', () => {
  const browser = new FakeBrowser();
  let t: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    t = await createTestApp((b) =>
      b.overrideProvider(PageCapturer).useValue(browser),
    );
  });
  afterAll(async () => {
    await t.app.close();
  });
  beforeEach(async () => {
    await t.reset();
    browser.jobs.length = 0;
    browser.pages.clear();
    browser.failPages.clear();
    browser.loginError = null;
    browser.gate = null;
    browser.before = null;
    browser.timeoutAfter.clear();
    browser.open = 0;
    browser.mostOpen = 0;
  });

  async function setup() {
    const owner = await t.signUp('Owner', 'owner@veriqa.test');
    const project = await t
      .http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'WEB', name: 'Web' })
      .expect(201);
    const projectId = project.body.data.id as string;
    return { owner, projectId, url: `/projects/${projectId}/visual/site` };
  }
  type Ctx = Awaited<ReturnType<typeof setup>>;

  const PUBLIC = 'http://8.8.8.8';
  const req = (
    c: Ctx,
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    cookie = c.owner.cookie,
  ) => t.http()[method](`${c.url}${path}`).set('Cookie', cookie);

  async function member(c: Ctx, role: string) {
    const email = `${role}@veriqa.test`;
    await t
      .http()
      .post(`/workspaces/${c.owner.workspaceId}/invitations`)
      .set('Cookie', c.owner.cookie)
      .send({ email, role })
      .expect(201);
    const res = await t
      .http()
      .post('/auth/register')
      .send({
        name: role,
        email,
        password: TEST_PASSWORD,
        invitationToken: t.mailer.lastLinkToken(email),
      })
      .expect(201);
    return sessionCookie(res);
  }

  async function addPage(c: Ctx, name: string, extra: object = {}) {
    await req(c, 'post', '/targets')
      .send({
        name,
        url: `${PUBLIC}/${name.toLowerCase().replace(/\s+/g, '-')}`,
        ...extra,
      })
      .expect(201);
  }

  /** Watches `n` more pages at once: "Page 001"… */
  async function fill(c: Ctx, n: number) {
    await t.db.execute(sql`
      insert into visual_targets (project_id, name, url, width, position)
      select ${c.projectId}, 'Page ' || lpad(i::text, 3, '0'), ${PUBLIC} || '/p/' || i, 400, i
      from generate_series(1, ${n}::int) i`);
  }

  type Check = {
    id: string;
    status: string;
    done: number;
    total: number;
    error: string | null;
    errors: { page: string; message: string }[];
    outcomes: Record<string, number>;
  };
  async function runCheck(c: Ctx): Promise<Check> {
    const started = await req(c, 'post', '/checks').expect(202);
    const id = started.body.data.id as string;
    for (let i = 0; i < 400; i++) {
      const res = await req(c, 'get', `/checks/${id}`).expect(200);
      if (res.body.data.status !== 'running') return res.body.data as Check;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error('check did not finish');
  }

  it('keeps the sign-in encrypted and checks who may change what', async () => {
    const c = await setup();
    const login = (body: object, cookie = c.owner.cookie) =>
      req(c, 'put', '/login', cookie).send(body);
    const base = { loginUrl: `${PUBLIC}/login`, username: 'qa@acme.test' };

    const empty = await req(c, 'get', '').expect(200);
    expect(empty.body.data).toMatchObject({ login: null, targets: [] });
    const noPassword = await login(base).expect(400);
    expect((noPassword.body as ErrorBody).error.code).toBe(
      'VISUAL_PASSWORD_REQUIRED',
    );

    const saved = await login({ ...base, password: 'Sup3r-secret!' }).expect(
      200,
    );
    expect(saved.body.data.login).toMatchObject({
      username: 'qa@acme.test',
      hasPassword: true,
    });
    expect(JSON.stringify(saved.body)).not.toContain('Sup3r-secret!');
    const stored = await t.db.execute(
      sql`select password_encrypted from visual_site_login`,
    );
    expect(JSON.stringify(stored.rows)).not.toContain('Sup3r-secret!');

    // trying the sign-in alone
    const ok = await req(c, 'post', '/login/test').expect(200);
    expect(ok.body.data).toEqual({ ok: true });
    expect(browser.jobs.at(-1)).toMatchObject({ targets: [] });
    browser.loginError = 'Sign-in failed: the site says "Wrong password".';
    const bad = await req(c, 'post', '/login/test').expect(422);
    expect((bad.body as ErrorBody).error).toMatchObject({
      code: 'VISUAL_LOGIN_FAILED',
      message: browser.loginError,
    });
    browser.loginError = null;

    // changing only the user name keeps the password
    await login({ ...base, username: 'other@acme.test' }).expect(200);
    await addPage(c, 'Home');
    // the login page is seen before signing in
    await addPage(c, 'Login page', { signedIn: false });
    const watched = (await req(c, 'get', '')).body as {
      data: { targets: { signedIn: boolean }[] };
    };
    expect(watched.data.targets.map((x) => x.signedIn)).toEqual([true, false]);
    await runCheck(c);
    expect(
      browser.jobs.at(-1)?.targets.map((x) => `${x.name}:${x.signedIn}`),
    ).toEqual(['Home:true', 'Login page:false']);
    expect(browser.jobs.at(-1)?.login).toMatchObject({
      username: 'other@acme.test',
      password: 'Sup3r-secret!',
    });

    const memberCookie = await member(c, 'member');
    const viewerCookie = await member(c, 'viewer');
    await login({ ...base, password: 'x' }, memberCookie).expect(403);
    await req(c, 'delete', '/login', memberCookie).expect(403);
    await req(c, 'get', '', viewerCookie).expect(200);
    await req(c, 'post', '/targets', viewerCookie)
      .send({ name: 'No', url: PUBLIC })
      .expect(403);
    await req(c, 'post', '/checks', viewerCookie).expect(403);
    const eve = await t.signUp('Eve', 'eve@veriqa.test');
    await req(c, 'get', '', eve.cookie).expect(404);

    await req(c, 'post', '/login/test', memberCookie).expect(403);
    await req(c, 'delete', '/login').expect(204);
    const none = await req(c, 'post', '/login/test').expect(409);
    expect((none.body as ErrorBody).error.code).toBe('VISUAL_NO_LOGIN');
    expect((await req(c, 'get', '')).body.data.login).toBeNull();
  });

  it('manages watched pages and refuses addresses on private networks', async () => {
    const c = await setup();
    const add = (body: object) => req(c, 'post', '/targets').send(body);
    await addPage(c, 'Home');
    const dup = await add({ name: 'Home', url: PUBLIC }).expect(409);
    expect((dup.body as ErrorBody).error.code).toBe('VISUAL_TARGET_NAME_TAKEN');

    for (const url of [
      'http://localhost:3000/',
      'http://127.0.0.1/',
      'http://10.0.0.5/admin',
      'http://192.168.1.1/',
      'http://169.254.169.254/latest/meta-data',
      'http://[::1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://0.0.0.0/',
    ]) {
      const res = await add({ name: 'Bad', url }).expect(400);
      expect((res.body as ErrorBody).error.code).toBe('VISUAL_URL_NOT_ALLOWED');
    }
    for (const url of [
      'file:///etc/passwd',
      'ftp://8.8.8.8/',
      'javascript:alert(1)',
      'not a url',
      `http://user:pw@8.8.8.8/`,
    ])
      await add({ name: 'Bad', url }).expect(400);
    for (const body of [
      { name: '', url: PUBLIC },
      { name: 'W', url: PUBLIC, width: 100 },
      { name: 'W', url: PUBLIC, width: 5000 },
      { name: 'W', url: PUBLIC, waitMs: 20000 },
      { name: 'W', url: PUBLIC, fullPage: 'yes' },
    ])
      await add(body).expect(400);

    const list = await req(c, 'get', '').expect(200);
    const id = list.body.data.targets[0].id as string;
    const patched = await req(c, 'patch', `/targets/${id}`)
      .send({ width: 390, fullPage: false })
      .expect(200);
    expect(patched.body.data.targets[0]).toMatchObject({
      width: 390,
      fullPage: false,
    });
    await req(c, 'patch', `/targets/${id}`)
      .send({ url: 'http://127.0.0.1/' })
      .expect(400);
    await req(c, 'patch', `/targets/not-a-uuid`).send({}).expect(404);

    expect(list.body.data.limits).toEqual({ targets: 200, hourlyTargets: 50 });
    await fill(c, 198);
    await add({ name: 'Number 200', url: PUBLIC }).expect(201);
    const full = await add({ name: 'One more', url: PUBLIC }).expect(400);
    expect((full.body as ErrorBody).error.code).toBe('VISUAL_TOO_MANY_TARGETS');
    await req(c, 'delete', `/targets/${id}`).expect(200);
    const second = (await req(c, 'get', '')).body.data.targets[1].id as string;
    await req(c, 'delete', `/targets/${second}`).expect(200);
    // a new page goes to the end of the list
    const added = await add({ name: 'One more', url: PUBLIC }).expect(201);
    expect(added.body.data.targets.at(-1).name).toBe('One more');
  });

  it('checks the pages, keeps what each one looked like and reports problems', async () => {
    const c = await setup();
    const none = await req(c, 'post', '/checks').expect(409);
    expect((none.body as ErrorBody).error.code).toBe('VISUAL_NO_TARGETS');
    await addPage(c, 'Home', { width: 400 });
    await addPage(c, 'Pricing', { width: 400 });

    // a second check while one runs is refused
    let release!: () => void;
    browser.gate = new Promise((r) => (release = r));
    const first = await req(c, 'post', '/checks').expect(202);
    expect(first.body.data).toMatchObject({ status: 'running', total: 2 });
    const busy = await req(c, 'post', '/checks').expect(409);
    expect((busy.body as ErrorBody).error.code).toBe('VISUAL_CHECK_RUNNING');
    release();
    for (let i = 0; i < 400; i++) {
      const r = await req(c, 'get', `/checks/${first.body.data.id as string}`);
      if (r.body.data.status !== 'running') break;
      await new Promise((x) => setTimeout(x, 30));
    }
    expect(browser.jobs[0].targets.map((x) => x.name)).toEqual([
      'Home',
      'Pricing',
    ]);
    expect(browser.jobs[0].targets[0]).toMatchObject({
      width: 400,
      fullPage: true,
    });

    // no baselines yet: both are new, approving them in one go makes them the baselines
    const checks = await req(c, 'get', '/checks').expect(200);
    const firstCheck = checks.body.data[0] as Check;
    expect(firstCheck).toMatchObject({ status: 'done', done: 2 });
    expect(firstCheck.outcomes.new).toBe(2);
    const shots = await t
      .http()
      .get(`/projects/${c.projectId}/visual?filter=review`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(shots.body.data).toHaveLength(2);
    expect(shots.body.data[0]).toMatchObject({ runId: null, runNumber: null });
    const approved = await req(
      c,
      'post',
      `/checks/${firstCheck.id}/approve-new`,
    ).expect(200);
    expect(approved.body.data.outcomes).toMatchObject({ new: 0, approved: 2 });

    // nothing changed: nothing to review. Then one page changes, another does not load
    expect((await runCheck(c)).outcomes).toMatchObject({
      passed: 2,
      changed: 0,
    });
    browser.pages.set('Home', png(400, 300, [[50, 50, 120, 60]]));
    browser.failPages.add('Pricing');
    const third = await runCheck(c);
    expect(third.outcomes.changed).toBe(1);
    expect(third.errors).toEqual([
      { page: 'Pricing', message: 'The page did not load.' },
    ]);
    expect(third).toMatchObject({ status: 'done', done: 2 });

    // a refused sign-in fails the whole check with a message a person can act on
    await req(c, 'put', '/login')
      .send({ loginUrl: `${PUBLIC}/login`, username: 'qa', password: 'bad' })
      .expect(200);
    browser.loginError =
      'Sign-in failed: the site still shows the password field.';
    browser.failPages.clear();
    const failed = await runCheck(c);
    expect(failed).toMatchObject({
      status: 'failed',
      error: browser.loginError,
      done: 0,
    });
    await req(c, 'get', '/checks/00000000-0000-4000-8000-000000000000').expect(
      404,
    );
    await req(c, 'get', '/checks/not-a-uuid').expect(404);
  });

  it('captures many pages in batches of 20, each in a browser of its own', async () => {
    const c = await setup();
    await fill(c, 45);
    await req(c, 'put', '/login')
      .send({ loginUrl: `${PUBLIC}/login`, username: 'qa', password: 'x' })
      .expect(200);
    const check = await runCheck(c);
    expect(check).toMatchObject({
      status: 'done',
      total: 45,
      done: 45,
      errors: [],
    });
    expect(check.outcomes.new).toBe(45);
    expect(browser.jobs.map((j) => j.targets.length)).toEqual([20, 20, 5]);
    expect(browser.jobs.every((j) => j.login?.password === 'x')).toBe(true);
    expect(
      new Set(browser.jobs.flatMap((j) => j.targets.map((x) => x.name))).size,
    ).toBe(45);
  });

  it('loses only the pages of a batch that ran out of time or crashed', async () => {
    const c = await setup();
    await fill(c, 45);
    browser.timeoutAfter.set(1, 18);
    browser.before = (n) => {
      if (n === 2) throw new CaptureError('The browser stopped: crashed');
    };
    const check = await runCheck(c);
    expect(browser.jobs).toHaveLength(3);
    expect(check).toMatchObject({ status: 'done', total: 45, done: 45 });
    expect(check.outcomes.new).toBe(23);
    expect(check.errors).toHaveLength(22);
    expect(check.errors.slice(0, 3)).toEqual([
      {
        page: 'Page 019',
        message: 'Not captured: the pages before it took too long.',
      },
      {
        page: 'Page 020',
        message: 'Not captured: the pages before it took too long.',
      },
      { page: 'Page 021', message: 'The browser stopped: crashed' },
    ]);
  });

  it('stops early when the sign-in is refused or the site gives nothing', async () => {
    const c = await setup();
    await fill(c, 60);
    await req(c, 'put', '/login')
      .send({ loginUrl: `${PUBLIC}/login`, username: 'qa', password: 'x' })
      .expect(200);
    // tried once: more wrong attempts could lock the customer's account
    browser.loginError = 'Sign-in failed.';
    expect(await runCheck(c)).toMatchObject({
      status: 'failed',
      error: 'Sign-in failed.',
      done: 0,
    });
    expect(browser.jobs).toHaveLength(1);

    // two batches in a row without one screenshot
    browser.jobs.length = 0;
    browser.loginError = null;
    for (const n of [1, 2, 3]) browser.timeoutAfter.set(n, 0);
    expect(await runCheck(c)).toMatchObject({
      status: 'failed',
      error: 'The check took too long and was stopped.',
      done: 20,
    });
    expect(browser.jobs).toHaveLength(2);
    // the next check starts normally: no browser place was lost
    browser.timeoutAfter.clear();
    expect(await runCheck(c)).toMatchObject({ status: 'done', done: 60 });
  });

  it('shares two browsers between projects, batch by batch', async () => {
    const c = await setup();
    await fill(c, 45);
    const others: Ctx[] = [];
    for (const key of ['TWO', 'SIX']) {
      const res = await t
        .http()
        .post(`/workspaces/${c.owner.workspaceId}/projects`)
        .set('Cookie', c.owner.cookie)
        .send({ key, name: key })
        .expect(201);
      const projectId = res.body.data.id as string;
      const o = { ...c, projectId, url: `/projects/${projectId}/visual/site` };
      await fill(o, 45);
      others.push(o);
    }
    let release!: () => void;
    browser.gate = new Promise((r) => (release = r));
    const all = [c, ...others];
    const ids: string[] = [];
    // the third one is not refused: it waits for its turn
    for (const x of all)
      ids.push(
        (await req(x, 'post', '/checks').expect(202)).body.data.id as string,
      );
    for (let i = 0; i < 100 && browser.jobs.length < 2; i++)
      await new Promise((r) => setTimeout(r, 20));
    expect(browser.jobs).toHaveLength(2);

    // still running after ten minutes: a second one is refused all the same
    await t.db.execute(
      sql`update visual_checks set started_at = now() - interval '1 hour'`,
    );
    const again = await req(c, 'post', '/checks').expect(409);
    expect((again.body as ErrorBody).error.code).toBe('VISUAL_CHECK_RUNNING');

    // trying a sign-in does not wait for the checks, one at a time
    await req(c, 'put', '/login')
      .send({ loginUrl: `${PUBLIC}/login`, username: 'qa', password: 'x' })
      .expect(200);
    const checksGate = browser.gate;
    let letSignIn!: () => void;
    browser.gate = new Promise((r) => (letSignIn = r));
    const trying = req(c, 'post', '/login/test').then((r) => r);
    for (let i = 0; i < 100 && browser.jobs.length < 3; i++)
      await new Promise((r) => setTimeout(r, 20));
    const busy = await req(c, 'post', '/login/test').expect(429);
    expect((busy.body as ErrorBody).error.code).toBe('VISUAL_BUSY');
    letSignIn();
    expect((await trying).status).toBe(200);
    browser.gate = checksGate;
    browser.mostOpen = 0;
    browser.jobs.length = 2;

    release();
    for (const [i, x] of all.entries())
      for (let n = 0; n < 600; n++) {
        const r = await req(x, 'get', `/checks/${ids[i]}`).expect(200);
        if (r.body.data.status === 'running') {
          await new Promise((y) => setTimeout(y, 30));
          continue;
        }
        expect(r.body.data).toMatchObject({ status: 'done', done: 45 });
        break;
      }
    expect(browser.jobs).toHaveLength(9);
    expect(browser.mostOpen).toBe(2);
    // the waiting project got a browser before the first ones went on
    expect(browser.jobs[2].targets).toHaveLength(20);
    expect(browser.jobs[2].login).toBeNull();
    const waiting = await req(others[1], 'get', '').expect(200);
    expect(browser.jobs[2].targets[0].id).toBe(waiting.body.data.targets[0].id);
  });

  it('checks every hour only up to 50 pages', async () => {
    const c = await setup();
    const every = (v: string) => req(c, 'put', '/schedule').send({ every: v });
    const code = (r: { body: unknown }) => (r.body as ErrorBody).error.code;
    await fill(c, 50);
    await every('hourly').expect(200);
    const more = { name: 'Page 51', url: PUBLIC };
    const full = await req(c, 'post', '/targets').send(more).expect(409);
    expect(code(full)).toBe('VISUAL_HOURLY_TOO_MANY_PAGES');
    await every('daily').expect(200);
    await req(c, 'post', '/targets').send(more).expect(201);
    expect(code(await every('hourly').expect(409))).toBe(
      'VISUAL_HOURLY_TOO_MANY_PAGES',
    );
    // refused: the schedule stays as it was
    expect((await req(c, 'get', '')).body.data.schedule.every).toBe('daily');
    await every('weekly').expect(200);
    await every('off').expect(200);
  });

  it('reports a bug from a page Veriqa captured itself, where no test is involved', async () => {
    const c = await setup();
    await addPage(c, 'Pricing');
    await runCheck(c);
    const visual = c.url.replace(/\/site$/, '');
    const get = (path: string) =>
      t.http().get(path).set('Cookie', c.owner.cookie).expect(200);
    const shot = (await get(visual)).body.data[0] as { id: string };
    const bugs = visual.replace(/visual$/, 'bugs');
    // reporting is a write: a viewer may not
    const viewer = await member(c, 'viewer');
    await t
      .http()
      .post(bugs)
      .set('Cookie', viewer)
      .send({ snapshotId: shot.id })
      .expect(403);
    const bug = await t
      .http()
      .post(bugs)
      .set('Cookie', c.owner.cookie)
      .send({ snapshotId: shot.id })
      .expect(201);
    expect(bug.body.data).toMatchObject({
      title: 'Visual regression: Pricing',
      runId: null,
      resultId: null,
    });
    expect(bug.body.data.attachments).toHaveLength(1);
    expect((await get(`${visual}/${shot.id}`)).body.data.status).toBe(
      'rejected',
    );
  });

  it('knows which addresses are private', async () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.0.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '::1',
      '::',
      'fd00::1',
      'fe80::1',
      '::ffff:10.0.0.1',
    ])
      expect(isPrivateAddress(ip)).toBe(true);
    for (const ip of [
      '8.8.8.8',
      '1.1.1.1',
      '172.32.0.1',
      '172.15.0.1',
      '93.184.216.34',
      '2606:4700:4700::1111',
    ])
      expect(isPrivateAddress(ip)).toBe(false);
    await expect(
      assertAllowedUrl('http://127.0.0.1', true),
    ).resolves.toBeInstanceOf(URL);
    await expect(
      assertAllowedUrl('http://127.0.0.1', false),
    ).rejects.toBeInstanceOf(UrlNotAllowed);
  });

  it('checks on a timer once per period, and says when something changed', async () => {
    const c = await setup();
    await addPage(c, 'Home');
    const viewer = await member(c, 'viewer');
    await req(c, 'put', '/schedule', viewer)
      .send({ every: 'daily' })
      .expect(403);
    await req(c, 'put', '/schedule').send({ every: 'yearly' }).expect(400);
    const set = await req(c, 'put', '/schedule')
      .send({ every: 'daily' })
      .expect(200);
    expect(set.body.data.schedule.every).toBe('daily');

    // the first screenshot becomes the approved one
    const first = await runCheck(c);
    await req(c, 'post', `/checks/${first.id}/approve-new`).expect(200);

    const schedules = t.app.get(VisualScheduleService);
    const checks = async () =>
      (await req(c, 'get', '/checks').expect(200)).body.data as Check[];
    await schedules.tick();
    expect(await checks()).toHaveLength(1); // not due yet

    browser.pages.set('Home', png(400, 300, [[10, 10, 60, 60]]));
    await t.db.execute(sql`update visual_schedules set next_run_at = now()`);
    await schedules.tick();
    await schedules.tick();
    for (let i = 0; i < 100; i++) {
      const latest = await checks();
      if (latest.length === 2 && latest[0].status !== 'running') break;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(await checks()).toHaveLength(2);
    await new Promise((r) => setTimeout(r, 200));
    const inbox = await t
      .http()
      .get(`/workspaces/${c.owner.workspaceId}/inbox`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(inbox.body.data.items[0]).toMatchObject({
      title: 'The website check found changes',
      body: 'Web · 1 pages changed',
    });

    const off = await req(c, 'put', '/schedule')
      .send({ every: 'off' })
      .expect(200);
    expect(off.body.data.schedule).toBeNull();
  });
});
