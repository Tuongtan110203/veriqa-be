import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { BugsModule } from '../bugs/bugs.module';
import { ProjectsModule } from '../projects/projects.module';
import { TestManagementModule } from '../test-management/test-management.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { AssistantController } from './controllers/assistant.controller';
import { FailureAnalysisController } from './controllers/failure-analysis.controller';
import { AssistantRepository } from './repositories/assistant.repository';
import { FailureClustersRepository } from './repositories/failure-clusters.repository';
import { FlakyRepository } from './repositories/flaky.repository';
import { AssistantActionsService } from './services/assistant-actions.service';
import { AssistantRagService } from './services/assistant-rag.service';
import { AssistantService } from './services/assistant.service';
import { AssistantToolsService } from './services/assistant-tools.service';
import { FlakyAnalysisService } from './services/flaky-analysis.service';
import { QuarantineRemindersService } from './services/quarantine-reminders.service';
import { FailureAnalysisService } from './services/failure-analysis.service';
import { FailureClusteringService } from './services/failure-clustering.service';
import { FlakyService } from './services/flaky.service';

/** Phase 4 — AI failure analysis, flaky detection & quarantine, and AI assistant (⌘J). */
import { MailModule } from '../mail/mail.module';
import { StorageModule } from '../storage/storage.module';
import { FailureAutoService } from './services/failure-auto.service';
import { AssistantSupportRepository } from './repositories/assistant-support.repository';
import { AssistantSupportService } from './services/assistant-support.service';
@Module({
  imports: [
    WorkspacesModule,
    ProjectsModule,
    AiModule,
    BugsModule,
    TestManagementModule,
    MailModule,
    StorageModule,
  ],
  controllers: [FailureAnalysisController, AssistantController],
  providers: [
    FailureClustersRepository,
    FlakyRepository,
    AssistantRepository,
    FailureClusteringService,
    FailureAnalysisService,
    FailureAutoService,
    FlakyService,
    FlakyAnalysisService,
    QuarantineRemindersService,
    AssistantRagService,
    AssistantToolsService,
    AssistantActionsService,
    AssistantService,
    AssistantSupportRepository,
    AssistantSupportService,
  ],
  exports: [
    FlakyService,
    FlakyAnalysisService,
    FailureAnalysisService,
    FailureAutoService,
    AssistantSupportService,
  ],
})
export class FailureAnalysisModule {}
