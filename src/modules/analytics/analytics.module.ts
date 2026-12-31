import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { AnalyticsController } from './controllers/analytics.controller';
import { ProjectAttentionController } from './controllers/project-attention.controller';
import { ProjectQualityController } from './controllers/project-quality.controller';
import { AnalyticsRepository } from './repositories/analytics.repository';
import { ProjectAttentionRepository } from './repositories/project-attention.repository';
import { ProjectQualityRepository } from './repositories/project-quality.repository';
import { AnalyticsService } from './services/analytics.service';
import { ProjectAttentionService } from './services/project-attention.service';
import { ProjectQualityService } from './services/project-quality.service';

/** Phase 3b — workspace dashboard & quality analytics over real runs and test cases. */
@Module({
  imports: [WorkspacesModule, ProjectsModule],
  controllers: [
    AnalyticsController,
    ProjectAttentionController,
    ProjectQualityController,
  ],
  providers: [
    AnalyticsRepository,
    AnalyticsService,
    ProjectAttentionRepository,
    ProjectAttentionService,
    ProjectQualityRepository,
    ProjectQualityService,
  ],
  exports: [AnalyticsService, ProjectAttentionService, ProjectQualityService],
})
export class AnalyticsModule {}
