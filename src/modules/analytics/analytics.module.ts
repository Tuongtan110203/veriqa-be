import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { AnalyticsController } from './controllers/analytics.controller';
import { ProjectAttentionController } from './controllers/project-attention.controller';
import { AnalyticsRepository } from './repositories/analytics.repository';
import { ProjectAttentionRepository } from './repositories/project-attention.repository';
import { AnalyticsService } from './services/analytics.service';
import { ProjectAttentionService } from './services/project-attention.service';

/** Phase 3b — workspace dashboard & quality analytics over real runs and test cases. */
@Module({
  imports: [WorkspacesModule, ProjectsModule],
  controllers: [AnalyticsController, ProjectAttentionController],
  providers: [
    AnalyticsRepository,
    AnalyticsService,
    ProjectAttentionRepository,
    ProjectAttentionService,
  ],
})
export class AnalyticsModule {}
