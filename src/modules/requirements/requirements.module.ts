import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { ProjectsModule } from '../projects/projects.module';
import { TestManagementModule } from '../test-management/test-management.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { GenerationsController } from './controllers/generations.controller';
import { RequirementsController } from './controllers/requirements.controller';
import { GenerationsRepository } from './repositories/generations.repository';
import { RequirementsRepository } from './repositories/requirements.repository';
import { DocumentTextService } from './services/document-text.service';
import { RequirementsService } from './services/requirements.service';
import { TestGenerationService } from './services/test-generation.service';

/** Phase 2 — requirement documents, AI analysis, AI test generation, traceability and coverage. */
@Module({
  imports: [ProjectsModule, WorkspacesModule, TestManagementModule, AiModule],
  controllers: [RequirementsController, GenerationsController],
  providers: [
    RequirementsRepository,
    GenerationsRepository,
    DocumentTextService,
    RequirementsService,
    TestGenerationService,
  ],
})
export class RequirementsModule {}
