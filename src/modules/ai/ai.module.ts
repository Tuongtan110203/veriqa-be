import { Module } from '@nestjs/common';
import { aiConfig, type AiConfig } from '../../config/ai.config';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { AiCatalog } from './catalog';
import { AiStatusController } from './controllers/ai-status.controller';
import { LlmClient } from './llm-client';
import { ProviderLlmClient } from './providers/provider-llm-client';
import { AiJobsRepository } from './repositories/ai-jobs.repository';
import { AiJobsService } from './services/ai-jobs.service';
import { AiSettingsService } from './services/ai-settings.service';

/**
 * Phase 2 — AI on the server's own keys (Anthropic / OpenAI / Gemini).
 * The platform picks the models and the per-workspace monthly budget (env); every call is metered in ai_jobs.
 */
@Module({
  imports: [WorkspacesModule],
  controllers: [AiStatusController],
  providers: [
    AiJobsRepository,
    {
      provide: AiCatalog,
      inject: [aiConfig.KEY],
      useFactory: (cfg: AiConfig) => new AiCatalog(cfg),
    },
    AiSettingsService,
    AiJobsService,
    // Port → adapter. e2e tests override LlmClient with a scripted fake.
    { provide: LlmClient, useClass: ProviderLlmClient },
  ],
  exports: [AiJobsService, AiSettingsService],
})
export class AiModule {}
