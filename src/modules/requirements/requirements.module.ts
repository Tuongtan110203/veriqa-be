import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { ProjectsModule } from '../projects/projects.module';
import { SecurityModule } from '../security/security.module';
import { TestManagementModule } from '../test-management/test-management.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { GenerationsController } from './controllers/generations.controller';
import {
  NotionConnectionController,
  NotionOAuthController,
} from './controllers/notion-connection.controller';
import { RequirementsController } from './controllers/requirements.controller';
import { FetchNotionClient, NotionClient } from './notion-client';
import { GenerationsRepository } from './repositories/generations.repository';
import { RequirementsRepository } from './repositories/requirements.repository';
import { WorkspaceNotionRepository } from './repositories/workspace-notion.repository';
import { DocumentTextService } from './services/document-text.service';
import { NotionConnectionService } from './services/notion-connection.service';
import { RequirementsService } from './services/requirements.service';
import { TestGenerationService } from './services/test-generation.service';

/** Phase 2 + Notion Import — requirement documents, Notion sync, AI analysis, AI test generation, traceability and coverage. */
@Module({
  imports: [
    ProjectsModule,
    WorkspacesModule,
    TestManagementModule,
    AiModule,
    SecurityModule,
  ],
  controllers: [
    RequirementsController,
    GenerationsController,
    NotionConnectionController,
    NotionOAuthController,
  ],
  providers: [
    RequirementsRepository,
    WorkspaceNotionRepository,
    GenerationsRepository,
    DocumentTextService,
    NotionConnectionService,
    RequirementsService,
    TestGenerationService,
    { provide: NotionClient, useClass: FetchNotionClient },
  ],
  exports: [
    RequirementsService,
    TestGenerationService,
    NotionConnectionService,
  ],
})
export class RequirementsModule {}
