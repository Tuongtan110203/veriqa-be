import { registerAs } from '@nestjs/config';

const env = (name: string) => process.env[name]?.trim() || null;
const num = (name: string) => {
  const v = env(name);
  return v !== null && Number.isFinite(Number(v)) ? Number(v) : null;
};

/**
 * Server-side AI: one key per provider plus the models every workspace uses. Workspaces never see keys or
 * choose models. Unset key → that provider is off; unset model → the best model of a provider with a key.
 */
export const aiConfig = registerAs('ai', () => ({
  keys: {
    anthropic: env('ANTHROPIC_API_KEY'),
    openai: env('OPENAI_API_KEY'),
    gemini: env('GEMINI_API_KEY'),
  },
  /** Optional OpenAI-compatible gateway URL (e.g. https://api.vcodex.ai/v1). */
  openaiBaseUrl: env('OPENAI_BASE_URL'),
  /** "<provider>:<model>" from the catalog (src/modules/ai/catalog.ts), e.g. gemini:gemini-3-flash-preview. */
  model: env('AI_MODEL'),
  lightModel: env('AI_LIGHT_MODEL'),
  /** USD each workspace may spend per calendar month; unset = no limit. */
  monthlyBudgetUsd: num('AI_MONTHLY_BUDGET_USD'),
  /** Test cases written per model call (1–20, default 3). Bigger = fewer requests, each one slower. */
  casesPerCall: Math.min(
    20,
    Math.max(1, Math.round(num('AI_CASES_PER_CALL') ?? 3)),
  ),
}));

export type AiConfig = ReturnType<typeof aiConfig>;
