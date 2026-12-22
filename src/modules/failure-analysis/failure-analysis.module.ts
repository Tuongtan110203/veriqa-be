import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { ProjectsModule } from '../projects/projects.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { AssistantController } from './controllers/assistant.controller';
import { FailureAnalysisController } from './controllers/failure-analysis.controller';
import { AssistantRepository } from './repositories/assistant.repository';
import { FailureClustersRepository } from './repositories/failure-clusters.repository';
import { FlakyRepository } from './repositories/flaky.repository';
import { AssistantRagService } from './services/assistant-rag.service';
import { AssistantService } from './services/assistant.service';
import { AssistantToolsService } from './services/assistant-tools.service';
import { FailureAnalysisService } from './services/failure-analysis.service';
import { FailureClusteringService } from './services/failure-clustering.service';
import { FlakyService } from './services/flaky.service';

/** Phase 4 — AI failure analysis, flaky detection & quarantine, and AI assistant (⌘J). */
@Module({
  imports: [WorkspacesModule, ProjectsModule, AiModule],
  controllers: [FailureAnalysisController, AssistantController],
  providers: [
    FailureClustersRepository,
    FlakyRepository,
    AssistantRepository,
    FailureClusteringService,
    FailureAnalysisService,
    FlakyService,
    AssistantRagService,
    AssistantToolsService,
    AssistantService,
  ],
  exports: [FlakyService, FailureAnalysisService],
})
export class FailureAnalysisModule {}
