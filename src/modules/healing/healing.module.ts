import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AutomationModule } from '../automation/automation.module';
import { ExecutionsModule } from '../executions/executions.module';
import { ProjectsModule } from '../projects/projects.module';
import { StorageModule } from '../storage/storage.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { HealingController } from './controllers/healing.controller';
import { HealingRepository } from './repositories/healing.repository';
import { HealingAnalysisService } from './services/healing-analysis.service';
import { HealingAutoScanService } from './services/healing-auto-scan.service';
import { HealingService } from './services/healing.service';

/** Phase 8 — self-healing locators under /projects/:projectId/healing. */
@Module({
  imports: [
    ProjectsModule,
    WorkspacesModule,
    AiModule,
    AutomationModule,
    ExecutionsModule,
    StorageModule,
  ],
  controllers: [HealingController],
  providers: [
    HealingRepository,
    HealingService,
    HealingAnalysisService,
    HealingAutoScanService,
  ],
  exports: [HealingService],
})
export class HealingModule {}
