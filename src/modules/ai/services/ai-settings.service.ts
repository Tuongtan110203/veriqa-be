import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { aiConfig, type AiConfig } from '../../../config/ai.config';
import { AiErrors } from '../ai.errors';
import {
  AiCatalog,
  type CatalogModel,
  DEFAULT_LIGHT_MODEL,
  DEFAULT_MODEL,
} from '../catalog';
import { AiJobsRepository } from '../repositories/ai-jobs.repository';

/** What a job needs to call a provider: the model to use plus the server's key for its provider. */
export interface AiTarget {
  model: CatalogModel;
  apiKey: string;
}

/**
 * The platform's AI setup (keys, models, budget all come from the server's env). Workspaces only learn
 * whether AI is ready; every job uses the configured model.
 */
@Injectable()
export class AiSettingsService implements OnModuleInit {
  private readonly log = new Logger(AiSettingsService.name);

  constructor(
    @Inject(aiConfig.KEY) private readonly cfg: AiConfig,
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
          `${name}=${id} is ${this.catalog.find(id) ? 'from a provider without a key' : 'not in the catalog'}; using ${this.model(name === 'AI_MODEL' ? 'default' : 'light')?.id ?? 'nothing (AI off)'}.`,
        );
    }
    const m = this.model('default');
    this.log.log(m ? `AI model: ${m.id}` : 'AI is off: no provider key set.');
  }

  /** The model jobs of this tier use; null when no provider has a key. */
  private model(tier: 'default' | 'light'): CatalogModel | null {
    return this.catalog.resolve(
      tier === 'light'
        ? (this.cfg.lightModel ?? DEFAULT_LIGHT_MODEL)
        : (this.cfg.model ?? DEFAULT_MODEL),
    );
  }

  /** Test cases each generation call writes. */
  get casesPerCall() {
    return this.cfg.casesPerCall;
  }

  /** For the app: can AI jobs start? (No model names, keys or prices are shown to workspaces.) */
  status() {
    return { ready: !!this.model('default') };
  }

  /** Model + server key for a job; throws when no provider is set up or the workspace used its monthly budget. */
  async target(
    workspaceId: string,
    tier: 'default' | 'light',
  ): Promise<AiTarget> {
    const model = this.model(tier);
    if (!model) throw AiErrors.notConfigured();
    const budget = this.cfg.monthlyBudgetUsd;
    if (budget !== null) {
      const { costUsd } = await this.jobs.monthUsage(workspaceId);
      if (costUsd >= budget) throw AiErrors.budgetExceeded();
    }
    return { model, ...this.catalog.credentials(model) };
  }
}
