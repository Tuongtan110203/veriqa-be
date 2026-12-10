/**
 * Prompts + output schemas for the two Phase 2 AI jobs. Each JSON Schema is what the model must return
 * (structured outputs); the matching zod schema validates it again before anything is stored.
 */
import { z } from 'zod';

const str = { type: 'string' } as const;
const nullableStr = { anyOf: [{ type: 'string' }, { type: 'null' }] } as const;
const strArray = { type: 'array', items: str } as const;
const obj = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

/* ───────── Requirement analysis ───────── */

export const ANALYSIS_SYSTEM = `You are a senior QA analyst. You read a software requirement document and extract what a test team needs.

Return:
- title: a short name for the requirement (max 12 words).
- module: the product area or feature it belongs to (1–3 words), or null if unclear.
- summary: 2–4 sentences on what must be built and why.
- acceptanceCriteria: each one a single, testable statement of behaviour. Keep the document's own criteria when it has them (one per item, reworded only to make them testable); otherwise derive them from the described behaviour, business rules, limits and error cases. No duplicates. At most 30.
- risks: quality risks and gaps a tester should raise — ambiguous wording, missing error handling, security or data concerns, edge cases the document does not cover. At most 8, each one sentence. Empty if there are none.

Write in the same language as the document. Do not invent features the document does not describe.`;

export const ANALYSIS_SCHEMA = obj({
  title: str,
  module: nullableStr,
  summary: str,
  acceptanceCriteria: strArray,
  risks: strArray,
});

export const AnalysisResult = z.object({
  title: z
    .string()
    .trim()
    .min(1)
    .transform((s) => s.slice(0, 200)),
  module: z
    .string()
    .trim()
    .nullable()
    .transform((s) => (s ? s.slice(0, 80) : null)),
  summary: z
    .string()
    .trim()
    .min(1)
    .transform((s) => s.slice(0, 4000)),
  acceptanceCriteria: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .transform((s) => s.slice(0, 1000)),
    )
    .transform((xs) => xs.slice(0, 30)),
  risks: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .transform((s) => s.slice(0, 500)),
    )
    .transform((xs) => xs.slice(0, 8)),
});
export type AnalysisResult = z.infer<typeof AnalysisResult>;

export function analysisPrompt(input: { fileName: string; text: string }) {
  return `Requirement document "${input.fileName}":\n\n<document>\n${input.text}\n</document>`;
}

/* ───────── Test generation ───────── */

export const SCENARIO_KINDS = [
  'positive',
  'negative',
  'boundary',
  'security',
] as const;
const PRIORITIES = ['critical', 'high', 'medium', 'low'] as const;
const TYPES = [
  'functional',
  'regression',
  'smoke',
  'api',
  'ui',
  'e2e',
  'performance',
  'security',
] as const;

/*
 * Test generation runs in two steps so the slow part happens in parallel:
 *   1. plan  — one short call: scenarios (one behaviour each) with a one-line title per test case;
 *   2. cases — the titles are split into small batches written in parallel, so no single reply is long
 *      (slow models take minutes for a long reply).
 */

const RULES = `- Every case must trace to one or more acceptance criteria by code (AC1, AC2…).
- Steps are concrete user or API actions with one observable expected result each. Put input values in "data" (null when there is none).
- Preconditions describe the state needed before step 1 (user, data, configuration).
- testData lists the specific data the case needs (accounts, amounts, files), or null.
- priority: critical for money, security or data loss; high for core flows; medium for secondary flows; low for cosmetic checks.
- confidence (0 to 1): how sure you are the case reflects the requirement as written. Use lower values when you had to assume behaviour the document does not state.
- Do not repeat cases that already exist (their titles are listed), and do not invent features the requirement does not describe.
Write in the same language as the requirement.`;

export const PLAN_SYSTEM = `You are a senior QA engineer planning manual test coverage for a requirement and its acceptance criteria.

Group the work into scenarios — one behaviour each — and list the test cases each scenario needs as short, distinct titles (what the case checks, not its steps).
- Together the scenarios must cover every acceptance criterion you were given.
- Prefer a few focused scenarios over many tiny ones; give risky behaviour (money, security, limits) more cases.
- No two titles may test the same thing, and the number of titles in all scenarios together must not exceed the total you were given.
- Do not repeat test cases that already exist (their titles are listed).
Write in the same language as the requirement.`;

export const PLAN_SCHEMA = obj({
  scenarios: {
    type: 'array',
    items: obj({
      title: str,
      description: str,
      kind: { type: 'string', enum: [...SCENARIO_KINDS] },
      criteriaCodes: strArray,
      caseTitles: strArray,
    }),
  },
});

const clip = (n: number) =>
  z
    .string()
    .trim()
    .transform((s) => s.slice(0, n));

export const PlanResult = z.object({
  scenarios: z.array(
    z.object({
      title: clip(300).pipe(z.string().min(1)),
      description: clip(2000),
      kind: z.enum(SCENARIO_KINDS),
      criteriaCodes: z.array(z.string().trim()),
      caseTitles: z.array(clip(300)).transform((xs) => xs.filter(Boolean)),
    }),
  ),
});
export type PlanResult = z.infer<typeof PlanResult>;

export const CASES_SYSTEM = `You are a senior QA engineer who writes manual test cases for one scenario of a requirement.

Write one full test case for each title you are given, in the same order, keeping the title's intent.
${RULES}`;

const STEP_SCHEMA = obj({ action: str, data: nullableStr, expected: str });
const CASE_SCHEMA = obj({
  title: str,
  priority: { type: 'string', enum: [...PRIORITIES] },
  type: { type: 'string', enum: [...TYPES] },
  criteriaCodes: strArray,
  confidence: { type: 'number' },
  preconditions: str,
  steps: { type: 'array', items: STEP_SCHEMA },
  testData: nullableStr,
});
export const CASES_SCHEMA = obj({
  cases: { type: 'array', items: CASE_SCHEMA },
});

const GeneratedCase = z.object({
  title: clip(300).pipe(z.string().min(3)),
  priority: z.enum(PRIORITIES),
  type: z.enum(TYPES),
  criteriaCodes: z.array(z.string().trim()),
  confidence: z.number().transform((n) => Math.min(1, Math.max(0, n))),
  preconditions: clip(5000),
  steps: z
    .array(
      z.object({
        action: clip(2000).pipe(z.string().min(1)),
        data: z
          .string()
          .nullable()
          .transform((s) => (s?.trim() ? s.trim().slice(0, 2000) : null)),
        expected: clip(2000),
      }),
    )
    .transform((xs) => xs.slice(0, 100)),
  testData: z
    .string()
    .nullable()
    .transform((s) => (s?.trim() ? s.trim().slice(0, 5000) : null)),
});
export const CasesResult = z.object({ cases: z.array(GeneratedCase) });

/** Scenarios with their cases — what is stored for a generation. */
export type GenerationResult = {
  scenarios: (Omit<PlanResult['scenarios'][number], 'caseTitles'> & {
    cases: z.infer<typeof GeneratedCase>[];
  })[];
};

type RequirementContext = {
  title: string;
  module: string | null;
  summary: string | null;
  criteria: { code: string; text: string }[];
  instructions: string | null;
  existingTitles: string[];
};

function context(input: RequirementContext) {
  const lines = [
    `Requirement: ${input.title}${input.module ? ` (module: ${input.module})` : ''}`,
    input.summary ? `Summary: ${input.summary}` : '',
    '',
    'Acceptance criteria:',
    ...input.criteria.map((c) => `${c.code}: ${c.text}`),
  ];
  if (input.existingTitles.length)
    lines.push(
      '',
      'Test cases that already exist for this requirement (do not repeat them):',
      ...input.existingTitles.map((t) => `- ${t}`),
    );
  if (input.instructions)
    lines.push(
      '',
      `Extra instructions from the tester:\n${input.instructions}`,
    );
  return lines;
}

const join = (lines: string[]) =>
  lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');

export function planPrompt(
  input: RequirementContext & { kinds: readonly string[]; maxCases: number },
) {
  return join([
    ...context(input),
    '',
    `Scenario kinds to cover: ${input.kinds.join(', ')}.`,
    `Plan at most ${input.maxCases} test cases in total.`,
  ]);
}

export function casesPrompt(
  input: RequirementContext & {
    scenario: {
      title: string;
      description: string;
      kind: string;
      criteriaCodes: string[];
    };
    titles: string[];
  },
) {
  const s = input.scenario;
  return join([
    ...context(input),
    '',
    `Scenario (${s.kind}): ${s.title}`,
    s.description ? `About: ${s.description}` : '',
    s.criteriaCodes.length ? `Covers: ${s.criteriaCodes.join(', ')}` : '',
    '',
    `Write these ${input.titles.length} test case${input.titles.length === 1 ? '' : 's'} for this scenario, one per title, in this order:`,
    ...input.titles.map((t, i) => `${i + 1}. ${t}`),
  ]);
}

/**
 * Fits the plan to the budget: at most `maxCases` titles in total (later ones are dropped) and at most 20 per
 * scenario; scenarios left without a title are dropped.
 */
export function fitPlan(plan: PlanResult, maxCases: number) {
  let left = maxCases;
  const out: PlanResult['scenarios'] = [];
  for (const s of plan.scenarios) {
    if (left <= 0) break;
    const titles = s.caseTitles.slice(0, Math.min(20, left));
    if (!titles.length) continue;
    out.push({ ...s, caseTitles: titles });
    left -= titles.length;
  }
  return out;
}

/**
 * Default cases written per call: short replies finish fast and in parallel. Keys limited by requests per day
 * (free tiers) do better with bigger batches — the server sets AI_CASES_PER_CALL.
 */
export const CASES_PER_CALL = 3;

/** Splits each scenario's titles into batches of at most `size` titles. */
export function caseBatches(
  scenarios: PlanResult['scenarios'],
  size = CASES_PER_CALL,
) {
  return scenarios.flatMap((s, scenario) => {
    const out: { scenario: number; titles: string[] }[] = [];
    for (let i = 0; i < s.caseTitles.length; i += size)
      out.push({ scenario, titles: s.caseTitles.slice(i, i + size) });
    return out;
  });
}
