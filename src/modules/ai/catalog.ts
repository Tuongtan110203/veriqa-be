import type { AiConfig } from '../../config/ai.config';

export type AiProvider = 'anthropic' | 'openai' | 'gemini';

export interface CatalogModel {
  /** Stored id: "<provider>:<model>" */
  id: string;
  provider: AiProvider;
  /** The provider's own model name, sent in the API call. */
  model: string;
  label: string;
  /** USD per 1M tokens; null = not known (cost not tracked). */
  inputUsdPerMTok: number | null;
  outputUsdPerMTok: number | null;
  /** Hint for the UI: which models suit analysis/generation vs light tasks. */
  tier: 'best' | 'balanced' | 'fast';
}

const m = (
  provider: AiProvider,
  model: string,
  label: string,
  input: number | null,
  output: number | null,
  tier: CatalogModel['tier'],
): CatalogModel => ({
  id: `${provider}:${model}`,
  provider,
  model,
  label,
  inputUsdPerMTok: input,
  outputUsdPerMTok: output,
  tier,
});

/**
 * Models Veriqa offers per provider, with first-party list prices (standard tier, short prompts).
 * Operator-maintained: check the providers' pricing pages when updating.
 *  - Anthropic: platform.claude.com pricing (Opus 5.5 is Anthropic's default model).
 *  - OpenAI: developers.openai.com/api/docs/pricing (checked 2026-11-28).
 *  - Gemini: ai.google.dev/gemini-api/docs/pricing (checked 2026-11-28; Argon uses the price from 2026-12-01).
 * OpenAI and Gemini model ids were taken from their docs but not yet called with a real key.
 */
export const STATIC_MODELS: CatalogModel[] = [
  m('anthropic', 'claude-opus-5-5', 'Claude Opus 5.5', 4, 20, 'best'),
  m('anthropic', 'claude-sonnet-5-5', 'Claude Sonnet 5.5', 2, 10, 'balanced'),
  m('anthropic', 'claude-haiku-5-5', 'Claude Haiku 5.5', 0.1, 0.5, 'fast'),
  m('openai', 'gpt-6.2-astra', 'GPT-6.2 Astra', 8, 40, 'best'),
  m('openai', 'gpt-6.2-sol', 'GPT-6.2 Sol', 2, 10, 'balanced'),
  m('gemini', 'gemini-4-argon', 'Gemini 4 Argon', 4, 20, 'best'),
  m('gemini', 'gemini-3.8-flash', 'Gemini 3.8 Flash', 0.75, 3.75, 'balanced'),
  m('gemini', 'gemini-4-hydrogen', 'Gemini 4 Hydrogen', 0.5, 3, 'fast'),
  m(
    'gemini',
    'gemini-3-flash-preview',
    'Gemini 3 Flash (preview)',
    0.5,
    3,
    'fast',
  ),
];

/** Ordered Gemini free-tier models to fall back across when one hits its daily quota. */
export const GEMINI_QUOTA_FALLBACKS = [
  'gemini-3-flash-preview',
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
] as const;

export interface SelectableModelDef {
  id: string;
  label: string;
  tier: CatalogModel['tier'];
  vision: boolean;
  minPlan: 'free' | 'team' | 'business' | 'enterprise';
  multiplier: number;
}

const PLAN_RANK: Record<SelectableModelDef['minPlan'], number> = {
  free: 0,
  team: 1,
  business: 2,
  enterprise: 3,
};

export function planAllowsModel(
  plan: SelectableModelDef['minPlan'],
  minPlan: SelectableModelDef['minPlan'],
): boolean {
  return (PLAN_RANK[plan] ?? 0) >= (PLAN_RANK[minPlan] ?? 0);
}

/** Models exposed in Plan & Billing selector (Enterprise unlocks ALL models + unlimited turns). */
export const SELECTABLE_GATEWAY_MODELS: SelectableModelDef[] = [
  {
    id: 'openai:qwen/qwen3.8-flash',
    label: 'Qwen 3.8 Flash',
    tier: 'fast',
    vision: true,
    minPlan: 'free',
    multiplier: 1,
  },
  {
    id: 'openai:qwen/qwen3.7-plus',
    label: 'Qwen 3.7 Plus',
    tier: 'balanced',
    vision: true,
    minPlan: 'team',
    multiplier: 1,
  },
  {
    id: 'openai:qwen/deepseek-v4.1-flash-1214',
    label: 'DeepSeek V4.1 Flash',
    tier: 'balanced',
    vision: true,
    minPlan: 'team',
    multiplier: 1,
  },
  {
    id: 'openai:qwen/qwen4-35b-a3b',
    label: 'Qwen 4 35B',
    tier: 'balanced',
    vision: true,
    minPlan: 'team',
    multiplier: 1,
  },
  {
    id: 'openai:qwen/qwen3.8-max',
    label: 'Qwen 3.8 Max',
    tier: 'best',
    vision: true,
    minPlan: 'business',
    multiplier: 1,
  },
  {
    id: 'openai:qwen/qwen4-max',
    label: 'Qwen 4 Max',
    tier: 'best',
    vision: true,
    minPlan: 'business',
    multiplier: 1,
  },
  {
    id: 'openai:qwen/kimi-k3.1-pro',
    label: 'Kimi K3.1 Pro',
    tier: 'best',
    vision: true,
    minPlan: 'business',
    multiplier: 1,
  },
  {
    id: 'openai:openai/gpt-6-luna',
    label: 'GPT-6 Luna',
    tier: 'best',
    vision: false,
    minPlan: 'enterprise',
    multiplier: 1,
  },
  {
    id: 'openai:qwen/qwen-plus',
    label: 'Qwen Plus',
    tier: 'balanced',
    vision: false,
    minPlan: 'enterprise',
    multiplier: 1,
  },
  {
    id: 'openai:qwen/qwen3.7-max',
    label: 'Qwen 3.7 Max',
    tier: 'best',
    vision: false,
    minPlan: 'enterprise',
    multiplier: 1,
  },
  {
    id: 'openai:qwen/glm-5.3',
    label: 'GLM 5.3',
    tier: 'balanced',
    vision: false,
    minPlan: 'enterprise',
    multiplier: 1,
  },
  // Flagship first-party models (Enterprise tier; require matching provider API key on server).
  {
    id: 'anthropic:claude-opus-5-5',
    label: 'Claude Opus 5.5',
    tier: 'best',
    vision: true,
    minPlan: 'enterprise',
    multiplier: 1,
  },
  {
    id: 'anthropic:claude-sonnet-5-5',
    label: 'Claude Sonnet 5.5',
    tier: 'balanced',
    vision: true,
    minPlan: 'enterprise',
    multiplier: 1,
  },
  {
    id: 'openai:gpt-6.2-astra',
    label: 'GPT-6.2 Astra',
    tier: 'best',
    vision: true,
    minPlan: 'enterprise',
    multiplier: 1,
  },
  {
    id: 'gemini:gemini-4-argon',
    label: 'Gemini 4 Argon',
    tier: 'best',
    vision: true,
    minPlan: 'enterprise',
    multiplier: 1,
  },
];

export const DEFAULT_MODEL = 'anthropic:claude-opus-5-5';
export const DEFAULT_LIGHT_MODEL = 'anthropic:claude-haiku-5-5';

/** Catalog + which providers can be used on this server (a key is configured). */
export class AiCatalog {
  readonly models: CatalogModel[] = STATIC_MODELS;

  constructor(private readonly cfg: AiConfig) {}

  available(p: AiProvider): boolean {
    return !!this.cfg.keys[p];
  }

  find(id: string): CatalogModel | undefined {
    const known = this.models.find((x) => x.id === id);
    if (known) return known;
    // Allow custom OpenAI-compatible model IDs (e.g. openai:qwen/qwen3.8-flash) when OPENAI_BASE_URL is set.
    if (this.cfg.openaiBaseUrl && id.startsWith('openai:')) {
      const model = id.slice('openai:'.length).trim();
      if (model) {
        return {
          id,
          provider: 'openai',
          model,
          label: model,
          inputUsdPerMTok: null,
          outputUsdPerMTok: null,
          tier: 'balanced',
        };
      }
    }
    return undefined;
  }

  isUsable(id: string): boolean {
    const model = this.find(id);
    return !!model && this.available(model.provider);
  }

  /**
   * The model a job really uses: the chosen one when its provider has a key, otherwise the first usable model
   * of the same tier (then any usable model). Null when no provider is configured at all.
   */
  resolve(id: string): CatalogModel | null {
    if (this.isUsable(id)) return this.find(id)!;
    const tier = this.find(id)?.tier;
    const usable = this.models.filter((x) => this.available(x.provider));
    return usable.find((x) => x.tier === tier) ?? usable[0] ?? null;
  }

  credentials(model: CatalogModel): { apiKey: string } {
    return { apiKey: this.cfg.keys[model.provider]! };
  }

  /** Cost of one call; 0 when the price is unknown. Haiku 5.5 costs 5× per token above 100K input tokens. */
  cost(id: string, inputTokens: number, outputTokens: number): number {
    const model = this.find(id);
    if (
      !model ||
      model.inputUsdPerMTok === null ||
      model.outputUsdPerMTok === null
    )
      return 0;
    const scale =
      model.model === 'claude-haiku-5-5' && inputTokens > 100_000 ? 5 : 1;
    return (
      ((inputTokens * model.inputUsdPerMTok +
        outputTokens * model.outputUsdPerMTok) *
        scale) /
      1_000_000
    );
  }
}
