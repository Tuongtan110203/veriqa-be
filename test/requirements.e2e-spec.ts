import { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { App } from 'supertest/types';
import {
  LlmError,
  type LlmRequest,
  type LlmResult,
} from '../src/modules/ai/llm-client';
import { aiConfig, type AiConfig } from '../src/config/ai.config';
import {
  caseBatches,
  fitPlan,
  type PlanResult,
} from '../src/modules/requirements/prompts';
import {
  CapturingMailer,
  createTestApp,
  type ErrorBody,
  ScriptedLlm,
} from './test-app';

type Ctx = Awaited<ReturnType<typeof createTestApp>>;
type User = { cookie: string; userId: string; workspaceId: string };
type Requirement = {
  id: string;
  code: string;
  title: string;
  module: string | null;
  format: string;
  fileName: string;
  status: 'pending' | 'analyzing' | 'analyzed' | 'failed';
  summary: string | null;
  risks: string[];
  error: string | null;
  criteriaCount: number;
  coveredCount: number;
  linkedCaseCount: number;
  criteria: {
    id: string;
    code: string;
    text: string;
    covered: boolean;
    testCaseIds: string[];
  }[];
  linkedCases: { id: string; code: string; title: string }[];
};
type Generation = {
  id: string;
  requirementId: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  error: string | null;
  model: string;
  costUsd: number;
  scenarios: {
    id: string;
    code: string;
    kind: string;
    criteriaCodes: string[];
  }[];
  cases: {
    id: string;
    scenarioId: string;
    title: string;
    status: 'new' | 'accepted' | 'rejected';
    criteriaCodes: string[];
    confidence: number;
    acceptedTestCaseId: string | null;
  }[];
};

const DOC = `# QR payment at merchant
Users scan a merchant VietQR and pay from their wallet.
- AC1: A valid QR pre-fills the merchant name and account.
- AC2: Payments of 10,000,000 VND or more require an OTP.
- AC3: Insufficient balance shows an inline error with a top-up shortcut.`;

const usage = (model = 'claude-opus-5-5') => ({
  model,
  inputTokens: 12_000,
  outputTokens: 3_000,
});

function analysisReply(over: Partial<Record<string, unknown>> = {}): LlmResult {
  return {
    json: {
      title: 'QR payment at merchant',
      module: 'Payments',
      summary: 'Pay a merchant by scanning VietQR, with OTP above a threshold.',
      acceptanceCriteria: [
        'A valid QR pre-fills the merchant name and account.',
        'Payments of 10,000,000 VND or more require an OTP.',
        'Insufficient balance shows an inline error with a top-up shortcut.',
      ],
      risks: ['Behaviour for expired QR codes is not described.'],
      ...over,
    },
    ...usage(),
  };
}

const step = (action: string, expected: string) => ({
  action,
  data: null,
  expected,
});
function generationReply(): LlmResult {
  return {
    json: {
      scenarios: [
        {
          title: 'Successful payment',
          description: 'Valid QR and enough balance.',
          kind: 'positive',
          criteriaCodes: ['AC1'],
          cases: [
            {
              title: 'Pay merchant with a valid static VietQR',
              priority: 'critical',
              type: 'e2e',
              criteriaCodes: ['AC1'],
              confidence: 0.96,
              preconditions: 'Verified user with 15,000,000 VND.',
              steps: [
                step('Scan the QR', 'Merchant name is pre-filled'),
                step('Confirm with PIN', 'Receipt is shown'),
              ],
              testData: 'QR 000201010211',
            },
          ],
        },
        {
          title: 'OTP step-up',
          description: 'Threshold at 10,000,000 VND.',
          kind: 'boundary',
          criteriaCodes: ['AC2'],
          cases: [
            {
              title: 'Pay exactly 10,000,000 VND asks for OTP',
              priority: 'high',
              type: 'functional',
              criteriaCodes: ['AC2'],
              confidence: 1.4, // clamped to 1
              preconditions: '',
              steps: [step('Pay 10,000,000 VND', 'OTP screen opens')],
              testData: null,
            },
            {
              title: 'Pay 9,999,999 VND does not ask for OTP',
              priority: 'high',
              type: 'functional',
              criteriaCodes: ['AC2'],
              confidence: 0.9,
              preconditions: '',
              steps: [
                step('Pay 9,999,999 VND', 'Payment completes without OTP'),
              ],
              testData: null,
            },
          ],
        },
        {
          title: 'Insufficient balance',
          description: '',
          kind: 'negative',
          criteriaCodes: ['AC3', 'AC9'],
          cases: [
            {
              title: 'Low balance shows inline error',
              priority: 'medium',
              type: 'ui',
              criteriaCodes: ['AC3', 'AC9'], // AC9 doesn't exist: ignored when linking
              confidence: 0.7,
              preconditions: 'Balance 1,000 VND.',
              steps: [step('Pay 50,000 VND', 'Inline error with Top up link')],
              testData: null,
            },
          ],
        },
      ],
    },
    ...usage(),
  };
}

/** Fake model for two-step generation: plan → scenarios with case titles, cases → the cases whose titles were asked for. */
function generationScript(): (req: LlmRequest) => LlmResult {
  const scenarios = (
    generationReply().json as {
      scenarios: {
        title: string;
        cases: { title: string }[];
        [k: string]: unknown;
      }[];
    }
  ).scenarios;
  return (req) => {
    const props = (req.schema as { properties: Record<string, unknown> })
      .properties;
    if ('scenarios' in props)
      return {
        json: {
          scenarios: scenarios.map(({ cases, ...sc }) => ({
            ...sc,
            caseTitles: cases.map((c) => c.title),
          })),
        },
        ...usage(),
      };
    const sc = scenarios.find((x) => req.user.includes(`: ${x.title}`));
    if (!sc) throw new Error('no scenario in prompt');
    const asked = sc.cases.filter((c) => req.user.includes(`. ${c.title}`));
    return { json: { cases: asked }, ...usage() };
  };
}

/** Minimal one-page PDF with `text` on it (offsets computed so the xref is valid). */
function pdfWith(text: string): Buffer {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  out += offsets
    .map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)
    .join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

describe('Requirements, AI analysis and test generation (e2e, phase 2)', () => {
  let app: INestApplication<App>;
  let mailer: CapturingMailer;
  let llm: ScriptedLlm;
  let db: Ctx['db'];
  let http: Ctx['http'];
  let reset: Ctx['reset'];
  let signUp: Ctx['signUp'];

  beforeAll(async () => {
    ({ app, mailer, llm, db, http, reset, signUp } = await createTestApp());
  });
  beforeEach(() => reset());
  afterAll(() => app.close());

  /* ---------- helpers ---------- */

  async function addMember(
    owner: User,
    name: string,
    email: string,
    role: string,
  ) {
    const user = await signUp(name, email);
    await http()
      .post(`/workspaces/${owner.workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .send({ email, role })
      .expect(201);
    await http()
      .post('/invitations/accept')
      .set('Cookie', user.cookie)
      .send({ token: mailer.lastLinkToken(email) })
      .expect(200);
    return user;
  }

  async function project(owner: User, key = 'VPW'): Promise<string> {
    const res = await http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key, name: `${key} app` })
      .expect(201);
    return (res.body.data as { id: string }).id;
  }

  /** Server keys from test/setup-env.ts */
  const KEY = 'test-anthropic-key';

  function upload(
    user: User,
    projectId: string,
    name: string,
    content: string | Buffer,
    fields: Record<string, string> = {},
  ) {
    let req = http()
      .post(`/projects/${projectId}/requirements`)
      .set('Cookie', user.cookie)
      .attach(
        'file',
        Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'),
        name,
      );
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    return req;
  }

  async function getReq(
    user: User,
    projectId: string,
    id: string,
  ): Promise<Requirement> {
    const res = await http()
      .get(`/projects/${projectId}/requirements/${id}`)
      .set('Cookie', user.cookie)
      .expect(200);
    return res.body.data as Requirement;
  }

  /** Background jobs finish within a few ms against the fake LLM; poll briefly. */
  async function until<T>(
    read: () => Promise<T>,
    done: (v: T) => boolean,
  ): Promise<T> {
    for (let i = 0; i < 100; i++) {
      const v = await read();
      if (done(v)) return v;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error('timed out waiting for background job');
  }

  const analyzed = (u: User, p: string, id: string) =>
    until(
      () => getReq(u, p, id),
      (r) => r.status !== 'analyzing',
    );

  async function getGen(
    user: User,
    projectId: string,
    id: string,
  ): Promise<Generation> {
    const res = await http()
      .get(`/projects/${projectId}/generations/${id}`)
      .set('Cookie', user.cookie)
      .expect(200);
    return res.body.data as Generation;
  }
  const finished = (u: User, p: string, id: string) =>
    until(
      () => getGen(u, p, id),
      (g) => g.status === 'succeeded' || g.status === 'failed',
    );

  /** Owner with BYOK on, one project and one analyzed requirement. */
  async function analyzedRequirement() {
    const owner = await signUp('Linh', 'linh@example.com');
    const projectId = await project(owner);
    llm.queue.push(analysisReply());
    const res = await upload(owner, projectId, 'qr-payment.md', DOC).expect(
      201,
    );
    const req = await analyzed(
      owner,
      projectId,
      (res.body.data as Requirement).id,
    );
    expect(req.status).toBe('analyzed');
    return { owner, projectId, req };
  }

  /* ---------- AI status (models, keys and budget are set by the platform) ---------- */

  /** The live AI config of the test app — tests change it and restore it. */
  const cfg = () => app.get<AiConfig>(aiConfig.KEY);
  async function withConfig(patch: Partial<AiConfig>, fn: () => Promise<void>) {
    const before = { ...cfg() };
    Object.assign(cfg(), patch);
    try {
      await fn();
    } finally {
      Object.assign(cfg(), before);
    }
  }

  it('AI status: any member sees whether AI is ready and which model runs, never a key', async () => {
    const owner = await signUp('Linh', 'linh@example.com');
    const viewer = await addMember(owner, 'Bao', 'bao@example.com', 'viewer');
    const outsider = await signUp('Mai', 'mai@example.com');
    const base = `/workspaces/${owner.workspaceId}/ai-status`;

    const res = await http().get(base).set('Cookie', viewer.cookie).expect(200);
    // models to choose from come only with an OpenAI-compatible gateway
    expect(res.body.data).toEqual({
      ready: true,
      plan: 'free',
      selectedModel: null,
      effectiveModel: 'anthropic:claude-opus-5-5',
      models: [],
    });
    expect(JSON.stringify(res.body)).not.toContain('test-anthropic-key');

    await http().get(base).expect(401);
    await http().get(base).set('Cookie', outsider.cookie).expect(404);
    // the old per-workspace settings are gone
    await http()
      .get(`/workspaces/${owner.workspaceId}/ai-settings`)
      .set('Cookie', owner.cookie)
      .expect(404);
    await http()
      .patch(`/workspaces/${owner.workspaceId}/ai-settings`)
      .set('Cookie', owner.cookie)
      .send({ defaultModel: 'anthropic:claude-haiku-5-5' })
      .expect(404);
  });
  it('upload validation: missing file, unsupported type, empty or unreadable file, roles, other workspaces', async () => {
    const owner = await signUp('Linh', 'linh@example.com');
    const viewer = await addMember(owner, 'Ha', 'ha@example.com', 'viewer');
    const outsider = await signUp('Sam', 'sam@example.com');
    const projectId = await project(owner);
    const code = (r: { body: unknown }) => (r.body as ErrorBody).error.code;

    expect(
      code(
        await http()
          .post(`/projects/${projectId}/requirements`)
          .set('Cookie', owner.cookie)
          .expect(400),
      ),
    ).toBe('FILE_REQUIRED');
    expect(
      code(await upload(owner, projectId, 'virus.exe', 'MZ…').expect(400)),
    ).toBe('UNSUPPORTED_FILE');
    expect(
      code(await upload(owner, projectId, 'empty.txt', '   \n  ').expect(422)),
    ).toBe('EMPTY_DOCUMENT');
    expect(
      code(
        await upload(
          owner,
          projectId,
          'broken.docx',
          'not a zip file at all',
        ).expect(422),
      ),
    ).toBe('UNREADABLE_FILE');
    expect(
      code(
        await upload(owner, projectId, 'big.txt', 'x'.repeat(400_001)).expect(
          413,
        ),
      ),
    ).toBe('DOCUMENT_TOO_LONG');
    const extra = await upload(owner, projectId, 'a.txt', DOC, {
      surprise: '1',
    }).expect(400);
    expect(code(extra)).toBe('VALIDATION_FAILED');

    await upload(viewer, projectId, 'a.txt', DOC).expect(403);
    expect(
      code(await upload(outsider, projectId, 'a.txt', DOC).expect(404)),
    ).toBe('PROJECT_NOT_FOUND');
    // viewers can read
    await http()
      .get(`/projects/${projectId}/requirements`)
      .set('Cookie', viewer.cookie)
      .expect(200);
    await http()
      .get(`/projects/${projectId}/requirements`)
      .set('Cookie', outsider.cookie)
      .expect(404);
  });

  it('analysis: extracts text, calls the chosen model with the server key, stores criteria/risks and meters the job', async () => {
    const { owner, projectId, req } = await analyzedRequirement();

    expect(req).toMatchObject({
      title: 'QR payment at merchant', // AI title replaces the file-name placeholder
      module: 'Payments',
      summary: expect.stringContaining('VietQR') as string,
      risks: ['Behaviour for expired QR codes is not described.'],
      criteriaCount: 3,
      coveredCount: 0,
      error: null,
    });
    expect(req.criteria.map((c) => c.code)).toEqual(['AC1', 'AC2', 'AC3']);
    expect(req.criteria.every((c) => !c.covered)).toBe(true);

    const call = llm.calls[0];
    expect(call).toMatchObject({
      provider: 'anthropic',
      apiKey: KEY,
      model: 'claude-opus-5-5',
      effort: 'medium',
    });
    expect(call.user).toContain('10,000,000 VND');

    // 12k in × $4 + 3k out × $20 per MTok = 0.048 + 0.06
    const [metered] = (
      await db.execute(
        sql`select input_tokens, output_tokens, cost_usd::float8 as cost from ai_jobs`,
      )
    ).rows as { input_tokens: number; output_tokens: number; cost: number }[];
    expect(metered).toMatchObject({
      input_tokens: 12_000,
      output_tokens: 3_000,
    });
    expect(metered.cost).toBeCloseTo(0.108, 4);

    const list = await http()
      .get(`/projects/${projectId}/requirements`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(list.body.data).toHaveLength(1);
    expect((list.body.data as Requirement[])[0]).not.toHaveProperty(
      'contentText',
    );
  });

  it('analysis of a PDF reads its text; failures and malformed replies mark the requirement failed', async () => {
    const owner = await signUp('Linh', 'linh@example.com');
    const projectId = await project(owner);

    llm.queue.push(analysisReply());
    const pdf = await upload(
      owner,
      projectId,
      'spec.pdf',
      pdfWith('Refunds must reach the wallet within 24 hours'),
    ).expect(201);
    expect(
      (await analyzed(owner, projectId, (pdf.body.data as Requirement).id))
        .status,
    ).toBe('analyzed');
    expect(llm.calls[0].user).toContain(
      'Refunds must reach the wallet within 24 hours',
    );

    llm.queue.push(
      new LlmError(
        'The AI provider rejected the API key. Check it in Settings → AI.',
      ),
    );
    const a = await upload(owner, projectId, 'a.md', DOC).expect(201);
    const failed = await analyzed(
      owner,
      projectId,
      (a.body.data as Requirement).id,
    );
    expect(failed).toMatchObject({
      status: 'failed',
      error: 'The AI provider rejected the API key. Check it in Settings → AI.',
    });

    llm.queue.push({ json: { title: 'x', summary: 42 }, ...usage() });
    const b = await upload(owner, projectId, 'b.md', DOC).expect(201);
    const malformed = await analyzed(
      owner,
      projectId,
      (b.body.data as Requirement).id,
    );
    expect(malformed.status).toBe('failed');
    expect(malformed.error).toMatch(/expected shape/);

    // the malformed reply was still billed; the rejected-key call was not
    const jobs = (
      await db.execute(
        sql`select status, cost_usd::float8 as cost from ai_jobs order by created_at`,
      )
    ).rows as { status: string; cost: number }[];
    expect(jobs.map((j) => j.status)).toEqual([
      'succeeded',
      'failed',
      'failed',
    ]);
    expect(jobs[1].cost).toBe(0);
    expect(jobs[2].cost).toBeGreaterThan(0);

    // retry works and keeps the user's own title
    await http()
      .patch(
        `/projects/${projectId}/requirements/${(b.body.data as Requirement).id}`,
      )
      .set('Cookie', owner.cookie)
      .send({ title: 'My own title', module: '' })
      .expect(200);
    llm.queue.push(analysisReply());
    await http()
      .post(
        `/projects/${projectId}/requirements/${(b.body.data as Requirement).id}/analyze`,
      )
      .set('Cookie', owner.cookie)
      .expect(202);
    const retried = await analyzed(
      owner,
      projectId,
      (b.body.data as Requirement).id,
    );
    expect(retried).toMatchObject({
      status: 'analyzed',
      title: 'My own title',
      module: 'Payments',
    });
  });

  it('AI_MODEL picks the model; one whose provider has no key falls back; the answering model is recorded', async () => {
    const owner = await signUp('Linh', 'linh@example.com');
    const projectId = await project(owner);

    await withConfig({ model: 'anthropic:claude-sonnet-5-5' }, async () => {
      llm.queue.push({ ...analysisReply(), model: 'claude-sonnet-5-5' });
      const res = await upload(owner, projectId, 'a.md', DOC).expect(201);
      await analyzed(owner, projectId, (res.body.data as Requirement).id);
      expect(llm.calls[0]).toMatchObject({
        provider: 'anthropic',
        model: 'claude-sonnet-5-5',
      });
    });

    // OpenAI has no key in tests → the best usable model (Opus) runs instead
    await withConfig({ model: 'openai:gpt-6.2-astra' }, async () => {
      llm.queue.push({ ...analysisReply(), model: 'claude-opus-5-5-20261101' });
      const res = await upload(owner, projectId, 'b.md', DOC).expect(201);
      await analyzed(owner, projectId, (res.body.data as Requirement).id);
      expect(llm.calls[1]).toMatchObject({
        provider: 'anthropic',
        model: 'claude-opus-5-5',
      });
    });
    const models = (
      await db.execute(sql`select model from ai_jobs order by created_at`)
    ).rows.map((r) => (r as { model: string }).model);
    expect(models).toEqual([
      'anthropic:claude-sonnet-5-5',
      'anthropic:claude-opus-5-5-20261101',
    ]);
  });
  it('monthly budget (AI_MONTHLY_BUDGET_USD, per workspace): no new AI job once this month’s spend reaches it', async () => {
    const { owner, projectId, req } = await analyzedRequirement(); // spent $0.108
    const other = await signUp('Mai', 'mai@example.com');
    await withConfig({ monthlyBudgetUsd: 0.1 }, async () => {
      const res = await http()
        .post(`/projects/${projectId}/requirements/${req.id}/analyze`)
        .set('Cookie', owner.cookie)
        .expect(409);
      expect((res.body as ErrorBody).error.code).toBe('AI_BUDGET_EXCEEDED');
      const gen = await http()
        .post(`/projects/${projectId}/requirements/${req.id}/generations`)
        .set('Cookie', owner.cookie)
        .send({})
        .expect(409);
      expect((gen.body as ErrorBody).error.code).toBe('AI_BUDGET_EXCEEDED');
      expect(llm.calls).toHaveLength(1);

      // another workspace has its own budget
      const otherProject = await project(other);
      llm.queue.push(analysisReply());
      const up = await upload(other, otherProject, 'a.md', DOC).expect(201);
      expect(
        (await analyzed(other, otherProject, (up.body.data as Requirement).id))
          .status,
      ).toBe('analyzed');
    });
  });
  it('generation needs an analyzed requirement; options are validated and passed to the model', async () => {
    const owner = await signUp('Linh', 'linh@example.com');
    const projectId = await project(owner);
    const pending = await upload(owner, projectId, 'a.md', DOC, {
      autoAnalyze: 'false',
    }).expect(201);
    const notReady = await http()
      .post(
        `/projects/${projectId}/requirements/${(pending.body.data as Requirement).id}/generations`,
      )
      .set('Cookie', owner.cookie)
      .send({})
      .expect(409);
    expect((notReady.body as ErrorBody).error.code).toBe(
      'REQUIREMENT_NOT_ANALYZED',
    );

    llm.queue.push(analysisReply());
    await http()
      .post(
        `/projects/${projectId}/requirements/${(pending.body.data as Requirement).id}/analyze`,
      )
      .set('Cookie', owner.cookie)
      .expect(202);
    const req = await analyzed(
      owner,
      projectId,
      (pending.body.data as Requirement).id,
    );

    const invalid = await http()
      .post(`/projects/${projectId}/requirements/${req.id}/generations`)
      .set('Cookie', owner.cookie)
      .send({ kinds: ['happy'], maxCases: 0 })
      .expect(400);
    expect(
      Object.keys((invalid.body as ErrorBody).error.details ?? {}).sort(),
    ).toEqual(['kinds', 'maxCases']);
    // maxCases: 100 is the most one generation may ask for
    for (const [maxCases, status] of [
      [101, 400],
      [100, 202],
    ] as const) {
      llm.fallback = generationScript();
      const r = await http()
        .post(`/projects/${projectId}/requirements/${req.id}/generations`)
        .set('Cookie', owner.cookie)
        .send({ maxCases })
        .expect(status);
      if (status === 202)
        await finished(owner, projectId, (r.body.data as Generation).id);
    }
    llm.calls.length = 0;

    llm.fallback = generationScript();
    const started = await http()
      .post(`/projects/${projectId}/requirements/${req.id}/generations`)
      .set('Cookie', owner.cookie)
      .send({
        kinds: ['positive', 'boundary'],
        maxCases: 3,
        instructions: 'Use VND.',
      })
      .expect(202);
    const gen = await finished(
      owner,
      projectId,
      (started.body.data as Generation).id,
    );
    expect(gen.status).toBe('succeeded');
    // 4 cases came back, maxCases 3 keeps the first three; the empty 3rd scenario is dropped
    expect(gen.cases).toHaveLength(3);
    expect(gen.scenarios.map((s) => s.code)).toEqual(['SC-1', 'SC-2']);
    expect(
      gen.cases.find((c) => c.title.startsWith('Pay exactly'))?.confidence,
    ).toBe(1);

    // 1 plan call, then one call per batch of titles (scenario 1: 1 title, scenario 2: 2 titles)
    const [plan, ...caseCalls] = llm.calls;
    expect(plan).toMatchObject({ effort: 'medium' });
    expect(plan.user).toContain(
      'AC2: Payments of 10,000,000 VND or more require an OTP.',
    );
    expect(plan.user).toContain('Scenario kinds to cover: positive, boundary.');
    expect(plan.user).toContain('Plan at most 3 test cases');
    expect(plan.user).toContain('Use VND.');
    expect(caseCalls).toHaveLength(2);
    expect(
      caseCalls.every(
        (c) => c.effort === 'high' && c.user.includes('Use VND.'),
      ),
    ).toBe(true);
    expect(
      caseCalls.some((c) => c.user.includes('Write these 2 test cases')),
    ).toBe(true);

    const history = await http()
      .get(`/projects/${projectId}/requirements/${req.id}/generations`)
      .set('Cookie', owner.cookie)
      .expect(200);
    // the maxCases: 100 run above plus this one
    expect(history.body.data).toHaveLength(2);
  });

  it('supports ISTQB techniques and uncapped depth (displays every generated case without maxCases limit)', async () => {
    const { owner, projectId, req } = await analyzedRequirement();
    llm.fallback = (r) => {
      if (r.user.includes('Scenario kinds to cover:')) {
        return {
          model: 'mock',
          inputTokens: 100,
          outputTokens: 60,
          json: {
            scenarios: [
              {
                title: 'Decision Table rules',
                description: 'Condition combinations',
                kind: 'decision_table',
                criteriaCodes: ['AC1'],
                caseTitles: ['Rule 1 valid', 'Rule 2 invalid', 'Rule 3 locked'],
              },
              {
                title: 'State Transitions',
                description: 'Account states',
                kind: 'state_transition',
                criteriaCodes: ['AC2'],
                caseTitles: ['Unverified to verified', 'Active to locked'],
              },
            ],
          },
        };
      }
      const titles = r.user
        .split('\n')
        .filter((l) => /^\d+\.\s/.test(l))
        .map((l) => l.replace(/^\d+\.\s/, ''));
      return {
        model: 'mock',
        inputTokens: 80,
        outputTokens: 80,
        json: {
          cases: titles.map((title) => ({
            title,
            priority: 'high',
            type: 'functional',
            criteriaCodes: ['AC1'],
            confidence: 0.9,
            preconditions: 'None',
            steps: [{ action: 'Execute', data: null, expected: 'Pass' }],
            testData: null,
          })),
        },
      };
    };

    const started = await http()
      .post(`/projects/${projectId}/requirements/${req.id}/generations`)
      .set('Cookie', owner.cookie)
      .send({
        kinds: [
          'decision_table',
          'equivalence_partitioning',
          'state_transition',
          'error_guessing',
        ],
        depth: 'deep',
      })
      .expect(202);

    const gen = await finished(
      owner,
      projectId,
      (started.body.data as Generation).id,
    );
    expect(gen.status).toBe('succeeded');
    expect(gen.cases).toHaveLength(5);
    expect(gen.scenarios.map((s) => s.kind)).toEqual([
      'decision_table',
      'state_transition',
    ]);
    const planCall = llm.calls.find((c) =>
      c.user.includes('Scenario kinds to cover:'),
    );
    expect(planCall).toBeDefined();
    expect(planCall!.user).toContain('Decision Table Testing');
    expect(planCall!.user).toContain('Coverage depth: deep');
    expect(planCall!.user).toContain('No fixed cap on case count');
  });

  it('review: accept creates linked test cases and coverage; reject/restore; all-or-nothing rules', async () => {
    const { owner, projectId, req } = await analyzedRequirement();
    const viewer = await addMember(owner, 'Ha', 'ha@example.com', 'viewer');
    llm.fallback = generationScript();
    const started = await http()
      .post(`/projects/${projectId}/requirements/${req.id}/generations`)
      .set('Cookie', owner.cookie)
      .send({})
      .expect(202);
    const gen = await finished(
      owner,
      projectId,
      (started.body.data as Generation).id,
    );
    expect(gen.cases).toHaveLength(4);
    const [qr, otp, , low] = gen.cases;
    const suite = await http()
      .post(`/projects/${projectId}/suites`)
      .set('Cookie', owner.cookie)
      .send({ name: 'Payments' })
      .expect(201);
    const reviewUrl = `/projects/${projectId}/generations/${gen.id}/review`;

    await http()
      .post(reviewUrl)
      .set('Cookie', viewer.cookie)
      .send({ accept: [qr.id] })
      .expect(403);

    const done = await http()
      .post(reviewUrl)
      .set('Cookie', owner.cookie)
      .send({
        accept: [qr.id, low.id],
        reject: [otp.id],
        suiteId: suite.body.data.id,
      })
      .expect(200);
    expect(done.body.data).toMatchObject({ rejected: 1, restored: 0 });
    const accepted = done.body.data.accepted as {
      generatedCaseId: string;
      testCaseId: string;
    }[];
    expect(accepted).toHaveLength(2);

    const tc = await http()
      .get(`/projects/${projectId}/test-cases/${accepted[0].testCaseId}`)
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(tc.body.data).toMatchObject({
      title: 'Pay merchant with a valid static VietQR',
      priority: 'critical',
      type: 'e2e',
      status: 'active',
      module: 'Payments',
      suite: { name: 'Payments' },
      tags: ['ai-generated'],
      stepCount: 2,
    });
    expect(tc.body.data.preconditions).toContain('Test data: QR 000201010211');

    const after = await getReq(owner, projectId, req.id);
    expect(after).toMatchObject({
      linkedCaseCount: 2,
      criteriaCount: 3,
      coveredCount: 2,
    });
    expect(after.criteria.map((c) => c.covered)).toEqual([true, false, true]); // AC1 (qr), AC3 (low); AC9 ignored

    const again = await http()
      .post(reviewUrl)
      .set('Cookie', owner.cookie)
      .send({ reject: [qr.id] })
      .expect(409);
    expect((again.body as ErrorBody).error.code).toBe(
      'GENERATED_CASE_ACCEPTED',
    );
    const foreign = await http()
      .post(reviewUrl)
      .set('Cookie', owner.cookie)
      .send({ accept: ['0190a8c1-0000-7000-8000-000000000000'] })
      .expect(404);
    expect((foreign.body as ErrorBody).error.code).toBe(
      'GENERATED_CASE_NOT_FOUND',
    );

    // a bad suite rolls back the whole review — the rejected case is still rejected, nothing new accepted
    await http()
      .post(reviewUrl)
      .set('Cookie', owner.cookie)
      .send({
        accept: [otp.id],
        suiteId: '0190a8c1-0000-7000-8000-000000000000',
      })
      .expect(404);
    expect(
      (await getGen(owner, projectId, gen.id)).cases.find(
        (c) => c.id === otp.id,
      )?.status,
    ).toBe('rejected');

    const restored = await http()
      .post(reviewUrl)
      .set('Cookie', owner.cookie)
      .send({ restore: [otp.id] })
      .expect(200);
    const restoredGen = (restored.body.data as { generation: Generation })
      .generation;
    expect(restoredGen.cases.find((c) => c.id === otp.id)?.status).toBe('new');

    // deleting the requirement keeps the test cases
    await http()
      .delete(`/projects/${projectId}/requirements/${req.id}`)
      .set('Cookie', owner.cookie)
      .expect(204);
    await http()
      .get(`/projects/${projectId}/test-cases/${accepted[0].testCaseId}`)
      .set('Cookie', owner.cookie)
      .expect(200);
    await http()
      .get(`/projects/${projectId}/requirements/${req.id}`)
      .set('Cookie', owner.cookie)
      .expect(404);
  });

  it('manual traceability: link a case to criteria, unlink, and re-analysis keeps links of unchanged criteria', async () => {
    const { owner, projectId, req } = await analyzedRequirement();
    const otherProject = await project(owner, 'OTH');
    const mk = async (p: string, title: string) =>
      (
        await http()
          .post(`/projects/${p}/test-cases`)
          .set('Cookie', owner.cookie)
          .send({ title })
          .expect(201)
      ).body.data.id as string;
    const caseId = await mk(projectId, 'Manual OTP check');
    const foreignCase = await mk(otherProject, 'Elsewhere');
    const base = `/projects/${projectId}/requirements/${req.id}/test-cases`;

    const linked = await http()
      .put(`${base}/${caseId}`)
      .set('Cookie', owner.cookie)
      .send({ criteria: ['AC2', 'AC3'] })
      .expect(200);
    expect(
      (linked.body.data as Requirement).criteria.map((c) => c.covered),
    ).toEqual([false, true, true]);

    const unknown = await http()
      .put(`${base}/${caseId}`)
      .set('Cookie', owner.cookie)
      .send({ criteria: ['AC7'] })
      .expect(400);
    expect((unknown.body as ErrorBody).error).toMatchObject({
      code: 'CRITERION_NOT_FOUND',
      details: { codes: ['AC7'] },
    });
    const notOurs = await http()
      .put(`${base}/${foreignCase}`)
      .set('Cookie', owner.cookie)
      .send({})
      .expect(404);
    expect((notOurs.body as ErrorBody).error.code).toBe('TEST_CASE_NOT_FOUND');

    // re-analysis: AC2 text unchanged → link kept; AC3 reworded → its link goes
    llm.queue.push(
      analysisReply({
        acceptanceCriteria: [
          'A valid QR pre-fills the merchant name and account.',
          'Payments of 10,000,000 VND or more require an OTP.',
          'Low balance shows an error.',
        ],
      }),
    );
    await http()
      .post(`/projects/${projectId}/requirements/${req.id}/analyze`)
      .set('Cookie', owner.cookie)
      .expect(202);
    const re = await analyzed(owner, projectId, req.id);
    expect(re.criteria.map((c) => c.covered)).toEqual([false, true, false]);
    expect(re.linkedCaseCount).toBe(1);

    // deleted cases don't count as coverage
    await http()
      .delete(`/projects/${projectId}/test-cases/${caseId}`)
      .set('Cookie', owner.cookie)
      .expect(204);
    expect((await getReq(owner, projectId, req.id)).coveredCount).toBe(0);
    await http()
      .post(`/projects/${projectId}/test-cases/${caseId}/restore`)
      .set('Cookie', owner.cookie)
      .expect(200);

    await http()
      .delete(`${base}/${caseId}`)
      .set('Cookie', owner.cookie)
      .expect(200);
    const after = await getReq(owner, projectId, req.id);
    expect(after).toMatchObject({ linkedCaseCount: 0, coveredCount: 0 });
    await http()
      .delete(`${base}/${caseId}`)
      .set('Cookie', owner.cookie)
      .expect(404);
  });

  it('generations are scoped to their project', async () => {
    const { owner, projectId, req } = await analyzedRequirement();
    const outsider = await signUp('Sam', 'sam@example.com');
    const otherProject = await project(owner, 'OTH');
    llm.fallback = generationScript();
    const started = await http()
      .post(`/projects/${projectId}/requirements/${req.id}/generations`)
      .set('Cookie', owner.cookie)
      .send({})
      .expect(202);
    const id = (started.body.data as Generation).id;
    await finished(owner, projectId, id);
    const wrong = await http()
      .get(`/projects/${otherProject}/generations/${id}`)
      .set('Cookie', owner.cookie)
      .expect(404);
    expect((wrong.body as ErrorBody).error.code).toBe('GENERATION_NOT_FOUND');
    await http()
      .get(`/projects/${projectId}/generations/${id}`)
      .set('Cookie', outsider.cookie)
      .expect(404);
    await http()
      .get(`/projects/${projectId}/generations/not-a-uuid`)
      .set('Cookie', owner.cookie)
      .expect(400);
  });
});

describe('generation plan helpers', () => {
  const sc = (title: string, n: number): PlanResult['scenarios'][number] => ({
    title,
    description: '',
    kind: 'positive',
    criteriaCodes: ['AC1'],
    caseTitles: Array.from({ length: n }, (_, i) => `${title} ${i + 1}`),
  });

  it('fitPlan keeps at most maxCases titles (20 per scenario) and drops empty scenarios', () => {
    const plan = {
      scenarios: [sc('A', 24), sc('B', 0), sc('C', 5), sc('D', 2)],
    };
    expect(
      fitPlan(plan, 30).map((s) => [s.title, s.caseTitles.length]),
    ).toEqual([
      ['A', 20],
      ['C', 5],
      ['D', 2],
    ]);
    expect(
      fitPlan(plan, 22).map((s) => [s.title, s.caseTitles.length]),
    ).toEqual([
      ['A', 20],
      ['C', 2],
    ]);
    expect(fitPlan(plan, 1).map((s) => s.caseTitles)).toEqual([['A 1']]);
    expect(fitPlan(plan, null).map((s) => s.caseTitles.length)).toEqual([
      24, 5, 2,
    ]);
  });

  it('caseBatches splits every scenario into batches of at most 3 titles, in order', () => {
    const batches = caseBatches([sc('A', 7), sc('B', 3), sc('C', 1)]);
    expect(batches.map((b) => [b.scenario, b.titles.length])).toEqual([
      [0, 3],
      [0, 3],
      [0, 1],
      [1, 3],
      [2, 1],
    ]);
    expect(batches[1].titles).toEqual(['A 4', 'A 5', 'A 6']);
    // AI_CASES_PER_CALL: bigger batches → fewer requests
    expect(
      caseBatches([sc('A', 7), sc('B', 3)], 10).map((b) => b.titles.length),
    ).toEqual([7, 3]);
  });
});
