import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { aiConfig, type AiConfig } from '../../../config/ai.config';
import { type Database, InjectDb } from '../../../db/database.module';
import { workspaces } from '../../../db/schema';
import type { WorkspacePlanId } from '../../workspaces/plans';
import { AiErrors } from '../ai.errors';
import {
  AiCatalog,
  type CatalogModel,
  DEFAULT_LIGHT_MODEL,
  DEFAULT_MODEL,
  planAllowsModel,
  SELECTABLE_GATEWAY_MODELS,
} from '../catalog';
import {
  type AiJobKind,
  AiJobsRepository,
} from '../repositories/ai-jobs.repository';

/** What a job needs to call a provider: the model to use plus the server's key for its provider. */
export interface AiTarget {
  model: CatalogModel;
  apiKey: string;
}

const VISION_KINDS = new Set<AiJobKind>(['visual_classification', 'explorer']);
const VISION_FALLBACK_MODEL = 'openai:qwen/qwen3.8-flash';

/**
 * The platform's AI setup (keys, gateway URL, budget) plus per-workspace model selection gated by billing plan.
 * Enterprise unlocks ALL models and unlimited AI turns.
 */
@Injectable()
export class AiSettingsService implements OnModuleInit {
  private readonly log = new Logger(AiSettingsService.name);

  constructor(
    @Inject(aiConfig.KEY) private readonly cfg: AiConfig,
    @InjectDb() private readonly db: Database,
    private readonly jobs: AiJobsRepository,
    private readonly catalog: AiCatalog,
  ) {}

  onModuleInit() {
    for (const [name, id] of [
      ['AI_MODEL', this.cfg.model],
      ['AI_LIGHT_MODEL', this.cfg.lightModel],
    ] as const) {
      if (id && !this.catalog.isUsable(id))
        this.log.warn(
          `${name}=${id} is ${this.catalog.find(id) ? 'from a provider without a key' : 'not in the catalog'}; using ${this.defaultModel(name === 'AI_MODEL' ? 'default' : 'light')?.id ?? 'nothing (AI off)'}.`,
        );
    }
    const m = this.defaultModel('default');
    this.log.log(m ? `AI model: ${m.id}` : 'AI is off: no provider key set.');
  }

  /** The platform's default model for a tier; null when no provider has a key. */
  private defaultModel(tier: 'default' | 'light'): CatalogModel | null {
    return this.catalog.resolve(
      tier === 'light'
        ? (this.cfg.lightModel ?? DEFAULT_LIGHT_MODEL)
        : (this.cfg.model ?? DEFAULT_MODEL),
    );
  }

  private async workspaceAiState(workspaceId: string): Promise<{
    plan: WorkspacePlanId;
    aiModel: string | null;
  }> {
    const [row] = await this.db
      .select({
        plan: workspaces.plan,
        planExpiresAt: workspaces.planExpiresAt,
        aiModel: workspaces.aiModel,
      })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);
    if (!row) return { plan: 'free', aiModel: null };
    const expired =
      row.plan !== 'free' &&
      row.planExpiresAt &&
      new Date(row.planExpiresAt).getTime() < Date.now();
    return {
      plan: expired ? 'free' : row.plan,
      aiModel: row.aiModel ?? null,
    };
  }

  /** Test cases each generation call writes. */
  get casesPerCall() {
    return this.cfg.casesPerCall;
  }

  /** Workspace AI readiness, active plan, chosen model, and plan-gated model catalog. */
  async status(workspaceId: string) {
    const fallback = this.defaultModel('default');
    const state = await this.workspaceAiState(workspaceId);
    const selectable = this.cfg.openaiBaseUrl
      ? SELECTABLE_GATEWAY_MODELS.map((m) => ({
          ...m,
          allowed: planAllowsModel(state.plan, m.minPlan),
          configured: this.catalog.isUsable(m.id),
        }))
      : [];

    const validSelected =
      state.aiModel &&
      selectable.some((m) => m.id === state.aiModel && m.allowed)
        ? state.aiModel
        : null;

    return {
      ready: !!fallback,
      plan: state.plan,
      selectedModel: validSelected,
      effectiveModel: validSelected ?? fallback?.id ?? null,
      models: selectable,
    };
  }

  /** Updates the workspace's preferred AI model (null = platform default). */
  async setWorkspaceModel(workspaceId: string, modelId: string | null) {
    const state = await this.workspaceAiState(workspaceId);
    if (modelId !== null) {
      const def = SELECTABLE_GATEWAY_MODELS.find((m) => m.id === modelId);
      if (!def || !this.catalog.isUsable(modelId)) {
        throw AiErrors.modelNotAvailable();
      }
      if (!planAllowsModel(state.plan, def.minPlan)) {
        throw AiErrors.modelPlanLocked(def.label, def.minPlan);
      }
    }
    await this.db
      .update(workspaces)
      .set({ aiModel: modelId })
      .where(eq(workspaces.id, workspaceId));
    return this.status(workspaceId);
  }

  /** Model + server key for a job; applies workspace model choice & vision fallback. */
  async target(
    workspaceId: string,
    tier: 'default' | 'light',
    kind?: AiJobKind,
  ): Promise<AiTarget> {
    const fallback = this.defaultModel(tier);
    if (!fallback) throw AiErrors.notConfigured();

    let chosen = fallback;
    if (this.cfg.openaiBaseUrl) {
      const state = await this.workspaceAiState(workspaceId);
      if (state.aiModel) {
        const def = SELECTABLE_GATEWAY_MODELS.find(
          (m) => m.id === state.aiModel,
        );
        if (
          def &&
          planAllowsModel(state.plan, def.minPlan) &&
          this.catalog.isUsable(def.id)
        ) {
          const needsVision = kind ? VISION_KINDS.has(kind) : false;
          if (needsVision && !def.vision) {
            chosen = this.catalog.resolve(VISION_FALLBACK_MODEL) ?? fallback;
          } else {
            chosen = this.catalog.find(def.id) ?? fallback;
          }
        }
      }
    }

    const budget = this.cfg.monthlyBudgetUsd;
    if (budget !== null) {
      const { costUsd } = await this.jobs.monthUsage(workspaceId);
      if (costUsd >= budget) throw AiErrors.budgetExceeded();
    }
    return { model: chosen, ...this.catalog.credentials(chosen) };
  }
}
