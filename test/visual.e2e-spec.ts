import { PNG } from 'pngjs';
import {
  createTestApp,
  type ErrorBody,
  sessionCookie,
  TEST_PASSWORD,
} from './test-app';

type Box = [x: number, y: number, w: number, h: number];

/** A white page with black boxes. */
function png(width: number, height: number, boxes: Box[] = []) {
  const img = new PNG({ width, height });
  img.data.fill(255);
  for (const [bx, by, bw, bh] of boxes)
    for (let y = by; y < by + bh; y++)
      for (let x = bx; x < bx + bw; x++)
        img.data.set([0, 0, 0, 255], (y * width + x) * 4);
  return PNG.sync.write(img, { filterType: 0 });
}

jest.setTimeout(180_000);

describe('Visual regression (e2e)', () => {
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

  async function setup() {
    const owner = await t.signUp('Owner', 'owner@veriqa.test');
    const project = await t
      .http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'PAY', name: 'Pay' })
      .expect(201);
    const projectId = project.body.data.id as string;
    const token = await t
      .http()
      .post(`/workspaces/${owner.workspaceId}/api-tokens`)
      .set('Cookie', owner.cookie)
      .send({ name: 'CI', scopes: ['results:write'] })
      .expect(201);
    const auth = `Bearer ${token.body.data.token as string}`;
    return { owner, projectId, auth, url: `/projects/${projectId}/visual` };
  }
  type Ctx = Awaited<ReturnType<typeof setup>>;

  /** One CI run with a single test that attaches the screenshot. */
  async function ci(
    c: Ctx,
    image: Buffer,
    file = 'home.visual.png',
    browser = 'chromium',
  ) {
    const base = `/ingest/projects/${c.projectId}/runs`;
    const run = await t
      .http()
      .post(base)
      .set('Authorization', c.auth)
      .send({ name: 'CI run', environment: 'staging' })
      .expect(201);
    const runId = (run.body.data.runId ?? run.body.data.id) as string;
    const res = await t
      .http()
      .post(`${base}/${runId}/results`)
      .set('Authorization', c.auth)
      .send({ results: [{ title: 'home', status: 'passed', browser }] })
      .expect((r) => {
        if (r.status >= 300) throw new Error(JSON.stringify(r.body));
      });
    const resultId = res.body.data.inserted[0].id as string;
    await t
      .http()
      .post(`${base}/${runId}/results/${resultId}/attachments`)
      .set('Authorization', c.auth)
      .attach('file', image, file)
      .expect((r) => {
        if (r.status >= 300) throw new Error(JSON.stringify(r.body));
      });
    await t
      .http()
      .patch(`${base}/${runId}/finish`)
      .set('Authorization', c.auth)
      .send({})
      .expect(200);
    return { runId, resultId };
  }

  type Item = {
    id: string;
    status: string;
    name: string;
    viewport: string;
    browser: string;
    device: string;
    diffRatio: number;
    hasBaseline: boolean;
  };
  async function list(c: Ctx, query = '') {
    const res = await t
      .http()
      .get(`${c.url}${query}`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    return {
      items: res.body.data as Item[],
      meta: res.body.meta as { total: number; pending: number },
    };
  }
  const post = (c: Ctx, id: string, action: string, body?: object) =>
    t
      .http()
      .post(`${c.url}/${id}/${action}`)
      .set('Cookie', c.owner.cookie)
      .send(body);
  const detail = async (c: Ctx, id: string) =>
    (await t.http().get(`${c.url}/${id}`).set('Cookie', c.owner.cookie)).body
      .data as Item & {
      regions: { code: string; x: number; kind: string | null }[];
      masks: { id: string }[];
      verdict: string | null;
    };

  it('keeps a baseline, finds what changed and lets a person decide', async () => {
    const c = await setup();
    const page = png(800, 600, [[40, 40, 100, 50]]);
    await ci(c, page);
    let now = await list(c);
    expect(now.items[0]).toMatchObject({
      name: 'home',
      status: 'new',
      viewport: '800',
      browser: 'chromium',
      device: 'desktop',
      hasBaseline: false,
    });
    // a newer screenshot replaces the unreviewed one
    await ci(c, page);
    now = await list(c);
    expect(now.meta).toMatchObject({ total: 1, pending: 1 });
    await post(c, now.items[0].id, 'approve').expect(200);

    // identical: passes without asking anyone
    await ci(c, page);
    expect((await list(c)).meta.pending).toBe(0);
    const passed = (await list(c, '?filter=passed')).items[0];
    await post(c, passed.id, 'approve').expect(409);
    await post(c, passed.id, 'analyze').expect(409);

    // a few stray pixels are tolerated, a small element that vanished is not
    await ci(
      c,
      png(800, 600, [
        [40, 40, 100, 50],
        [600, 20, 6, 6],
      ]),
    );
    expect((await list(c)).meta.pending).toBe(0);
    await ci(
      c,
      png(800, 600, [
        [40, 40, 100, 50],
        [600, 20, 12, 10],
      ]),
    );
    expect((await list(c)).meta.pending).toBe(1);

    // two areas changed
    const changed = png(800, 600, [
      [40, 40, 100, 50],
      [400, 300, 80, 40],
      [700, 500, 60, 60],
    ]);
    await ci(c, changed);
    const item = (await list(c)).items[0];
    expect(item).toMatchObject({ status: 'changed', hasBaseline: true });
    expect(item.diffRatio).toBeGreaterThan(0.01);
    let shot = await detail(c, item.id);
    expect(shot.regions.map((r) => r.code)).toEqual(['R1', 'R2']);
    expect(shot.regions[0].x).toBeCloseTo(50, 0);
    for (const which of ['current', 'baseline', 'diff'])
      await t
        .http()
        .get(`${c.url}/${item.id}/image/${which}`)
        .set('Cookie', c.owner.cookie)
        .expect('content-type', 'image/png')
        .expect(200);
    await t
      .http()
      .get(`${c.url}/${item.id}/image/other`)
      .set('Cookie', c.owner.cookie)
      .expect(404);

    // AI sees both pictures and names the areas
    t.llm.queue.push({
      json: {
        verdict: 'Two blocks appeared.',
        regions: [
          {
            code: 'R1',
            kind: 'regression',
            title: 'Black box',
            reasoning: 'Unexpected.',
            confidence: 1.7,
          },
          {
            code: 'R9',
            kind: 'noise',
            title: 'ghost',
            reasoning: '',
            confidence: 0.5,
          },
        ],
      },
      model: 'claude-opus-5-5',
      inputTokens: 10,
      outputTokens: 10,
    });
    const analyzed = await post(c, item.id, 'analyze').expect(200);
    expect(analyzed.body.data.verdict).toBe('Two blocks appeared.');
    expect(analyzed.body.data.regions[0]).toMatchObject({
      kind: 'regression',
      confidence: 1,
    });
    expect(analyzed.body.data.regions[1].kind).toBeNull();
    expect(t.llm.calls[0].images).toHaveLength(2);
    expect(t.llm.calls[0].user).toContain('R2:');
    const failed = await post(c, item.id, 'analyze').expect(502);
    expect((failed.body as ErrorBody).error.code).toBe('VISUAL_AI_FAILED');

    // ignoring one area leaves the other; ignoring both passes
    const masked = await post(c, item.id, 'masks', {
      x: 48,
      y: 48,
      w: 15,
      h: 12,
      reason: 'Ad',
    }).expect(201);
    expect(masked.body.data.regions).toHaveLength(1);
    expect(masked.body.data.status).toBe('changed');
    const both = await post(c, item.id, 'masks', {
      x: 85,
      y: 80,
      w: 15,
      h: 20,
    }).expect(201);
    expect(both.body.data).toMatchObject({ status: 'passed', regions: [] });
    for (const bad of [
      { x: -1, y: 0, w: 1, h: 1 },
      { x: 0, y: 0, w: 0, h: 1 },
    ])
      await post(c, item.id, 'masks', bad).expect(400);
    // removing a mask brings the difference back
    const maskId = (await detail(c, item.id)).masks[0].id;
    const unmasked = await t
      .http()
      .delete(`${c.url}/${item.id}/masks/${maskId}`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(unmasked.body.data.status).toBe('changed');

    // rejected: the baseline stays, so the same page is flagged again
    await post(c, item.id, 'reject').expect(200);
    await ci(c, changed);
    shot = await detail(c, (await list(c)).items[0].id);
    expect(shot.status).toBe('changed');
    // approved: it is the new baseline
    await post(c, shot.id, 'approve').expect(200);
    await ci(c, changed);
    expect((await list(c)).meta.pending).toBe(0);
  });

  it('separates browsers and widths, survives run deletion and ignores bad files', async () => {
    const c = await setup();
    const first = await ci(c, png(800, 600));
    await post(c, (await list(c)).items[0].id, 'approve').expect(200);

    await ci(c, png(800, 600), 'home.visual.png', 'webkit');
    await ci(c, png(390, 800), 'home.visual.png');
    // an ordinary screenshot and a broken one are not compared, and the upload still succeeds
    await ci(c, png(10, 10), 'screenshot.png');
    await ci(c, Buffer.from('not a png'), 'broken.visual.png');
    const now = await list(c);
    expect(
      now.items.map((i) => `${i.browser} ${i.viewport} ${i.device}`).sort(),
    ).toEqual(['chromium 390 mobile', 'webkit 800 desktop']);

    await t
      .http()
      .delete(`/projects/${c.projectId}/runs/${first.runId}`)
      .set('Cookie', c.owner.cookie)
      .expect(204);
    // the baseline outlives the run it came from; a taller page is a change
    await ci(c, png(800, 700));
    const taller = (await list(c)).items.find(
      (i) => i.viewport === '800' && i.browser === 'chromium',
    )!;
    expect(taller).toMatchObject({ status: 'changed', hasBaseline: true });
  });

  it('applies the role matrix and keeps workspaces apart', async () => {
    const c = await setup();
    await ci(c, png(100, 100));
    const id = (await list(c)).items[0].id;
    await t
      .http()
      .post(`/workspaces/${c.owner.workspaceId}/invitations`)
      .set('Cookie', c.owner.cookie)
      .send({ email: 'view@veriqa.test', role: 'viewer' })
      .expect(201);
    const joined = await t
      .http()
      .post('/auth/register')
      .send({
        name: 'Viewer',
        email: 'view@veriqa.test',
        password: TEST_PASSWORD,
        invitationToken: t.mailer.lastLinkToken('view@veriqa.test'),
      });
    const viewer = sessionCookie(joined);
    const eve = await t.signUp('Eve', 'eve@veriqa.test');

    await t.http().get(`${c.url}/${id}`).expect(401);
    await t.http().get(`${c.url}/${id}`).set('Cookie', viewer).expect(200);
    await t
      .http()
      .get(`${c.url}/${id}/image/current`)
      .set('Cookie', viewer)
      .expect(200);
    for (const action of ['approve', 'reject', 'analyze', 'masks'])
      await t
        .http()
        .post(`${c.url}/${id}/${action}`)
        .set('Cookie', viewer)
        .expect(403);
    await t.http().get(c.url).set('Cookie', eve.cookie).expect(404);

    const other = await t
      .http()
      .post(`/workspaces/${eve.workspaceId}/projects`)
      .set('Cookie', eve.cookie)
      .send({ key: 'EVL', name: 'Evil' })
      .expect(201);
    await t
      .http()
      .get(
        `/projects/${other.body.data.id as string}/visual/${id}/image/current`,
      )
      .set('Cookie', eve.cookie)
      .expect(404);
  });
});
