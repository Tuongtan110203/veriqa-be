import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AutomationModule } from '../automation/automation.module';
import { ExecutionsModule } from '../executions/executions.module';
import { ProjectsModule } from '../projects/projects.module';
import { TestManagementModule } from '../test-management/test-management.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { PrImpactController } from './controllers/pr-impact.controller';
import { PrImpactRepository } from './repositories/pr-impact.repository';
import { PrActionsService } from './services/pr-actions.service';
import { PrChangeAnalysisService } from './services/pr-change-analysis.service';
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
  ],
  controllers: [PrImpactController],
  providers: [
    PrImpactRepository,
    PrImpactService,
    PrChangeAnalysisService,
    PrProposalsService,
    PrActionsService,
  ],
})
export class PrImpactModule {}
