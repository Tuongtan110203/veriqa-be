import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AutomationModule } from '../automation/automation.module';
import { ExecutionsModule } from '../executions/executions.module';
import { SecurityModule } from '../security/security.module';
import { ProjectsModule } from '../projects/projects.module';
import { TestManagementModule } from '../test-management/test-management.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { GithubWebhookController } from './controllers/github-webhook.controller';
import { PrImpactController } from './controllers/pr-impact.controller';
import { PrImpactRepository } from './repositories/pr-impact.repository';
import { PrActionsService } from './services/pr-actions.service';
import { PrChangeAnalysisService } from './services/pr-change-analysis.service';
import { PrWebhooksRepository } from './repositories/pr-webhooks.repository';
import { PrWebhookService } from './services/pr-webhook.service';
import { PrImpactService } from './services/pr-impact.service';
import { PrProposalsService } from './services/pr-proposals.service';

/** Phase 7 — pull request impact analysis under /projects/:projectId/pull-requests. */
@Module({
  imports: [
    ProjectsModule,
    WorkspacesModule,
    AiModule,
    AutomationModule,
    ExecutionsModule,
    TestManagementModule,
    SecurityModule,
  ],
  controllers: [PrImpactController, GithubWebhookController],
  providers: [
    PrImpactRepository,
    PrWebhooksRepository,
    PrWebhookService,
    PrImpactService,
    PrChangeAnalysisService,
    PrProposalsService,
    PrActionsService,
  ],
  exports: [PrImpactService],
})
export class PrImpactModule {}
