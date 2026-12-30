import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import { createTestApp, ErrorBody } from './test-app';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

describe('CI Ingest (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<Awaited<ReturnType<typeof createTestApp>>['http']>;
  let reset: () => Promise<void>;
  let signUp: Awaited<ReturnType<typeof createTestApp>>['signUp'];

  beforeAll(async () => {
    const ctx = await createTestApp();
    app = ctx.app;
    http = ctx.http();
    reset = ctx.reset;
    signUp = ctx.signUp;
  });

  beforeEach(async () => {
    await reset();
  });

  afterAll(async () => {
    await app.close();
  });

  it('links the report of a CI job to the runs it sent', async () => {
    const owner = await signUp('Owner', 'owner@veriqa.test', 'Acme');
    const other = await signUp('Other', 'other@veriqa.test', 'Other');
    const project = async (o: typeof owner, key: string) => {
      const p = await http
        .post(`/workspaces/${o.workspaceId}/projects`)
        .set('Cookie', o.cookie)
        .send({ key, name: key })
        .expect(201);
      const t = await http
        .post(`/workspaces/${o.workspaceId}/api-tokens`)
        .set('Cookie', o.cookie)
        .send({ name: 'CI', scopes: ['results:write'] })
        .expect(201);
      const at = `/ingest/projects/${p.body.data.id as string}/runs`;
      const auth = `Bearer ${t.body.data.token as string}`;
      return {
        id: p.body.data.id as string,
        at,
        auth,
        start: async (ciUrl?: string) =>
          (
            await http
              .post(at)
              .set('Authorization', auth)
              .send({ name: 'CI', ciUrl })
              .expect(201)
          ).body.data as { id: string; reportUrl: string | null },
        link: (body: object, token = auth) =>
          http.put(`${at}/report`).set('Authorization', token).send(body),
      };
    };
    const a = await project(owner, 'PAY');
    const b = await project(other, 'WEB');
    const ciUrl = 'https://github.com/org/repo/actions/runs/7';
    const reportUrl = 'https://report-7.example.com/index.html?x=1#suites';
    const [one, two, later] = [
      await a.start(ciUrl),
      await a.start(ciUrl),
      await a.start(`${ciUrl}1`),
    ];
    const foreign = await b.start(ciUrl);
    expect(one.reportUrl).toBeNull();
    // the tests are over by the time the report is published
    await http
      .patch(`${a.at}/${one.id}/finish`)
      .set('Authorization', a.auth)
      .send({ status: 'passed' })
      .expect(200);

    const res = await a.link({ ciUrl, reportUrl }).expect(200);
    expect(res.body.data).toEqual({ runs: 2 });
    const shown = async (o: typeof owner, projectId: string, id: string) =>
      (
        await http
          .get(`/projects/${projectId}/runs/${id}`)
          .set('Cookie', o.cookie)
          .expect(200)
      ).body.data.reportUrl as string | null;
    expect(await shown(owner, a.id, one.id)).toBe(reportUrl);
    expect(await shown(owner, a.id, two.id)).toBe(reportUrl);
    expect(await shown(owner, a.id, later.id)).toBeNull();
    expect(await shown(other, b.id, foreign.id)).toBeNull();

    // the address ends up in a link: nothing but http(s)
    for (const bad of [
      'javascript:alert(1)',
      'data:text/html,x',
      'report-7.example.com',
      '',
      `https://example.com/${'x'.repeat(1000)}`,
    ])
      await a.link({ ciUrl, reportUrl: bad }).expect(400);
    await a.link({ reportUrl }).expect(400);
    const none = await a.link({ ciUrl: 'https://ci/none', reportUrl });
    expect(none.status).toBe(404);
    expect((none.body as ErrorBody).error.code).toBe('RUN_NOT_FOUND');
    // somebody else's token
    await a.link({ ciUrl, reportUrl }, b.auth).expect(404);
    await a.link({ ciUrl, reportUrl }, 'Bearer nope').expect(401);
  });

  it('ingests an automated Playwright run end-to-end and links test cases', async () => {
    const owner = await signUp('Owner', 'owner@veriqa.test', 'Acme');
    const projRes = await http
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'PAY', name: 'Payments', defaultEnvironment: 'staging' })
      .expect(201);
    const projectId = projRes.body.data.id as string;

    const proj2Res = await http
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'WEB', name: 'Web', defaultEnvironment: 'development' })
      .expect(201);
    const otherProjectId = proj2Res.body.data.id as string;

    // Create a test case
    const tcRes = await http
      .post(`/projects/${projectId}/test-cases`)
      .set('Cookie', owner.cookie)
      .send({
        title: 'User pays with QR',
        format: 'steps',
        steps: [{ action: 'Scan QR', expected: 'Payment succeeds' }],
      })
      .expect(201);
    const tcId = tcRes.body.data.id as string;
    const tcCode = tcRes.body.data.code as string;

    // Create a project-scoped API token for PAY
    const tokRes = await http
      .post(`/workspaces/${owner.workspaceId}/api-tokens`)
      .set('Cookie', owner.cookie)
      .send({
        name: 'PAY CI',
        projectId,
        scopes: ['results:write'],
      })
      .expect(201);
    const bearer = `Bearer ${tokRes.body.data.token as string}`;

    // Missing/invalid token -> 401
    await http
      .post(`/ingest/projects/${projectId}/runs`)
      .send({ name: 'No auth' })
      .expect(401);
    await http
      .post(`/ingest/projects/${projectId}/runs`)
      .set('Authorization', 'Bearer vq_live_invalid')
      .send({ name: 'Bad auth' })
      .expect(401);

    // Project-scoped token on another project -> 404
    await http
      .post(`/ingest/projects/${otherProjectId}/runs`)
      .set('Authorization', bearer)
      .send({ name: 'Wrong project' })
      .expect(404);

    // Token without results:write -> 403
    const readOnlyTok = await http
      .post(`/workspaces/${owner.workspaceId}/api-tokens`)
      .set('Cookie', owner.cookie)
      .send({ name: 'Readonly', scopes: ['cases:read'] })
      .expect(201);
    const roRes = await http
      .post(`/ingest/projects/${projectId}/runs`)
      .set('Authorization', `Bearer ${readOnlyTok.body.data.token as string}`)
      .send({ name: 'Forbidden' })
      .expect(403);
    expect((roRes.body as ErrorBody).error.code).toBe(
      'INSUFFICIENT_TOKEN_SCOPE',
    );

    // 1. Start automated run
    const startRes = await http
      .post(`/ingest/projects/${projectId}/runs`)
      .set('Authorization', bearer)
      .send({
        name: 'Playwright E2E #482',
        branch: 'main',
        commitSha: 'abc1234',
        ciProvider: 'github_actions',
        ciUrl: 'https://github.com/org/repo/actions/runs/482',
        browsers: ['chromium'],
      })
      .expect(201);
    const runId = startRes.body.data.id as string;
    expect(startRes.body.data.kind).toBe('automated');
    expect(startRes.body.data.status).toBe('running');
    expect(startRes.body.data.environment).toBe('staging');

    // 2. Ingest batch of results (one linked by its case code, one failed)
    const batchRes = await http
      .post(`/ingest/projects/${projectId}/runs/${runId}/results`)
      .set('Authorization', bearer)
      .send({
        results: [
          {
            title: `User pays with QR @${tcCode}`,
            caseCode: tcCode,
            status: 'passed',
            browser: 'chromium',
            filePath: 'tests/pay.spec.ts',
            line: 12,
            durationMs: 1200,
            stdout: 'QR scanned OK',
          },
          {
            title: 'Handles expired QR',
            status: 'failed',
            browser: 'firefox',
            filePath: 'tests/pay.spec.ts',
            line: 30,
            durationMs: 3400,
            retries: 1,
            errorMessage: 'Expected 400, got 500',
            stackTrace:
              'Error: Expected 400, got 500\n  at tests/pay.spec.ts:35',
            steps: [
              { action: 'Open QR modal (100ms)', status: 'passed' },
              {
                action: 'Verify status 400 (300ms)',
                status: 'failed',
                actual: 'Expected 400, got 500',
              },
            ],
          },
        ],
      })
      .expect(201);

    expect(batchRes.body.data.inserted).toHaveLength(2);
    expect(batchRes.body.data.inserted[0].testCaseId).toBe(tcId);
    expect(batchRes.body.data.run.total).toBe(2);
    expect(batchRes.body.data.run.passed).toBe(1);
    expect(batchRes.body.data.run.failed).toBe(1);
    expect(batchRes.body.data.run.browsers).toEqual(
      expect.arrayContaining(['chromium', 'firefox']),
    );

    const failedResultId = batchRes.body.data.inserted[1].id as string;

    // 3. Upload screenshot attachment for failed result
    const attRes = await http
      .post(
        `/ingest/projects/${projectId}/runs/${runId}/results/${failedResultId}/attachments`,
      )
      .set('Authorization', bearer)
      .field('kind', 'screenshot')
      .attach('file', TINY_PNG, 'failure.png')
      .expect(201);
    const attId = attRes.body.data.id as string;
    expect(attRes.body.data.kind).toBe('screenshot');

    // Verify paginated results endpoint
    const p1 = await http
      .get(`/projects/${projectId}/runs/${runId}/results?page=1&pageSize=1`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(p1.body.data).toHaveLength(1);
    expect(p1.body.meta).toEqual({ page: 1, pageSize: 1, total: 2 });

    const p2 = await http
      .get(`/projects/${projectId}/runs/${runId}/results?page=2&pageSize=1`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(p2.body.data).toHaveLength(1);
    expect(p2.body.data[0].id).toBe(failedResultId);
    expect(p2.body.meta).toEqual({ page: 2, pageSize: 1, total: 2 });

    // Verify attachment is downloadable via standard authenticated route
    await http
      .get(
        `/projects/${projectId}/runs/${runId}/results/${failedResultId}/attachments/${attId}`,
      )
      .set('Cookie', owner.cookie)
      .expect(200);

    // Verify steps were persisted on the automated result detail
    const failedDetail = await http
      .get(`/projects/${projectId}/runs/${runId}/results/${failedResultId}`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(failedDetail.body.data.steps).toHaveLength(2);
    expect(failedDetail.body.data.steps[1].status).toBe('failed');
    expect(failedDetail.body.data.steps[1].actual).toBe(
      'Expected 400, got 500',
    );

    // 4. Finish run (status auto-computed to 'failed' because failed > 0)
    const finishRes = await http
      .patch(`/ingest/projects/${projectId}/runs/${runId}/finish`)
      .set('Authorization', bearer)
      .send({ durationMs: 5000 })
      .expect(200);
    expect(finishRes.body.data.status).toBe('failed');
    expect(finishRes.body.data.durationMs).toBe(5000);
    expect(finishRes.body.data.finishedAt).toBeTruthy();

    // 5. Cannot ingest into a closed run -> 409 RUN_CLOSED
    const closedRes = await http
      .post(`/ingest/projects/${projectId}/runs/${runId}/results`)
      .set('Authorization', bearer)
      .send({ results: [{ title: 'Late', status: 'passed' }] })
      .expect(409);
    expect((closedRes.body as ErrorBody).error.code).toBe('RUN_CLOSED');

    // 6. Test case lastResult was updated to 'passed'
    const tcAfter = await http
      .get(`/projects/${projectId}/test-cases/${tcId}`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(tcAfter.body.data.lastResult).toBe('passed');

    // 7. Manual run rejects CI ingest -> 409 RUN_NOT_AUTOMATED
    const manualRunRes = await http
      .post(`/projects/${projectId}/runs`)
      .set('Cookie', owner.cookie)
      .send({ name: 'Manual check', environment: 'staging', all: true })
      .expect(201);
    const notAutoRes = await http
      .post(
        `/ingest/projects/${projectId}/runs/${manualRunRes.body.data.id}/results`,
      )
      .set('Authorization', bearer)
      .send({ results: [{ title: 'X', status: 'passed' }] })
      .expect(409);
    expect((notAutoRes.body as ErrorBody).error.code).toBe('RUN_NOT_AUTOMATED');
  });

  describe('results sent by CI', () => {
    let owner: Awaited<ReturnType<typeof signUp>>;
    let projectId: string;
    let runId: string;
    let bearer: string;
    const attempt = (over: Record<string, unknown> = {}) => ({
      title: 'Voucher is applied',
      suiteName: 'Checkout',
      filePath: 'tests/voucher.spec.ts',
      browser: 'chromium',
      status: 'failed',
      retries: 0,
      errorMessage: 'first try',
      ...over,
    });
    const send = async (results: object[]) => {
      const res = await http
        .post(`/ingest/projects/${projectId}/runs/${runId}/results`)
        .set('Authorization', bearer)
        .send({ results })
        .expect(201);
      return res.body.data as {
        inserted: Array<{ id: string }>;
        run: Record<string, number>;
      };
    };
    const detail = async (id: string) =>
      (
        await http
          .get(`/projects/${projectId}/runs/${runId}/results/${id}`)
          .set('Cookie', owner.cookie)
          .expect(200)
      ).body.data as Record<string, unknown>;

    beforeEach(async () => {
      owner = await signUp('Owner', 'owner@veriqa.test', 'Acme');
      const project = await http
        .post(`/workspaces/${owner.workspaceId}/projects`)
        .set('Cookie', owner.cookie)
        .send({ key: 'PAY', name: 'Payments' })
        .expect(201);
      projectId = project.body.data.id as string;
      const token = await http
        .post(`/workspaces/${owner.workspaceId}/api-tokens`)
        .set('Cookie', owner.cookie)
        .send({ name: 'CI', projectId, scopes: ['results:write'] })
        .expect(201);
      bearer = `Bearer ${token.body.data.token as string}`;
      const run = await http
        .post(`/ingest/projects/${projectId}/runs`)
        .set('Authorization', bearer)
        .send({ name: 'Playwright Run #22' })
        .expect(201);
      runId = run.body.data.id as string;
    });

    it('accepts files whose name has no extension, by their content', async () => {
      const { inserted } = await send([attempt()]);
      const base = `/projects/${projectId}/runs/${runId}/results/${inserted[0].id}/attachments`;
      const upload = (data: Buffer, filename: string, contentType: string) =>
        http
          .post(`/ingest${base}`)
          .set('Authorization', bearer)
          .attach('file', data, { filename, contentType });
      const png = 'image/png';
      const webm = Buffer.from('1a45dfa3010203', 'hex');
      const jpg = Buffer.from('ffd8ffe000104a46', 'hex');

      const accepted: [Buffer, string, string, string, string][] = [
        [TINY_PNG, 'Failure Screenshot', png, 'Failure Screenshot.png', png],
        // the content decides, not the claim
        [TINY_PNG, 'took 1.5s', 'text/html', 'took 1.5s.png', png],
        [jpg, 'photo', png, 'photo.jpg', 'image/jpeg'],
        [webm, 'video', 'video/webm', 'video.webm', 'video/webm'],
        [
          Buffer.from('<script>alert(1)</script>'),
          'error-context',
          'text/markdown; charset=utf-8',
          'error-context.md',
          'text/plain; charset=utf-8',
        ],
        // a name that was fine before stays as it is
        [TINY_PNG, 'Shot.PNG', png, 'Shot.PNG', png],
      ];
      for (const [data, filename, claimed, name, type] of accepted) {
        const res = await upload(data, filename, claimed).expect(201);
        expect(res.body.data).toMatchObject({ name });
        const file = await http
          .get(`${base}/${res.body.data.id as string}`)
          .set('Cookie', owner.cookie)
          .expect(200);
        expect(file.headers['content-type']).toBe(type);
      }

      const refused: [string, string, string][] = [
        ['<svg xmlns="http://www.w3.org/2000/svg"/>', 'logo', 'image/svg+xml'],
        ['<html></html>', 'page', 'text/html'],
        ['<html></html>', 'page.html', 'text/html'],
        // says PNG, is not
        ['<html></html>', 'shot', png],
        ['x', 'shot', png],
      ];
      for (const [data, filename, claimed] of refused) {
        const res = await upload(Buffer.from(data), filename, claimed);
        expect(res.status).toBe(400);
      }
      expect((await detail(inserted[0].id)).attachments).toHaveLength(
        accepted.length,
      );
    });

    it('counts a test that failed twice once, sent together or one by one', async () => {
      const other = attempt({ title: 'Login', status: 'passed' });
      const { inserted, run } = await send([
        attempt(),
        other,
        attempt({ retries: 1, errorMessage: 'second try' }),
      ]);
      expect(run).toMatchObject({ total: 2, passed: 1, failed: 1 });
      // one id per line sent, in the same order: files are attached by it
      expect(inserted).toHaveLength(3);
      expect(inserted[2].id).toBe(inserted[0].id);
      expect(inserted[1].id).not.toBe(inserted[0].id);
      expect((await detail(inserted[1].id)).title).toBe('Login');

      const late = await send([
        attempt({ title: 'Logout', status: 'passed' }),
        attempt({ retries: 2, errorMessage: 'third try' }),
      ]);
      expect(late.run).toMatchObject({ total: 3, passed: 2, failed: 1 });
      expect(late.inserted[1].id).toBe(inserted[0].id);
      expect((await detail(late.inserted[0].id)).title).toBe('Logout');
      expect(await detail(inserted[0].id)).toMatchObject({
        retries: 2,
        errorMessage: 'third try',
      });
    });

    it('is flaky, not failed, when a retry passes, and keeps the error', async () => {
      const passed = { status: 'flaky', retries: 1, errorMessage: undefined };
      const { inserted, run } = await send([attempt(), attempt(passed)]);
      expect(run).toMatchObject({ total: 1, failed: 0, flaky: 1 });
      expect(await detail(inserted[0].id)).toMatchObject({
        status: 'flaky',
        errorMessage: 'first try',
      });
      const b = attempt({ title: 'B' });
      const [first] = (await send([b])).inserted;
      const after = await send([{ ...b, ...passed }]);
      expect(after.inserted[0].id).toBe(first.id);
      expect(after.run).toMatchObject({ total: 2, failed: 0, flaky: 2 });
      expect((await detail(first.id)).errorMessage).toBe('first try');
    });

    it.each([
      ['browser', { browser: 'firefox' }],
      ['file', { filePath: 'tests/other.spec.ts' }],
      ['suite', { suiteName: 'Cart' }],
    ])('keeps tests of the same name apart by %s', async (_name, over) => {
      const { run } = await send([
        attempt(),
        attempt({ ...over, retries: 1, status: 'passed' }),
      ]);
      expect(run).toMatchObject({ total: 2, passed: 1, failed: 1 });
      const later = await send([
        attempt({ ...over, retries: 2, status: 'passed' }),
      ]);
      expect(later.run).toMatchObject({ total: 2, passed: 1, failed: 1 });
    });
  });
});
