import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { SecurityModule } from '../security/security.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { SuitesController } from './controllers/suites.controller';
import { TestCasesController } from './controllers/test-cases.controller';
import { TestomatImportController } from './controllers/testomat-import.controller';
import { ImportEvents } from './import-events';
import { RevisionsRepository } from './repositories/revisions.repository';
import { SuitesRepository } from './repositories/suites.repository';
import { TagsRepository } from './repositories/tags.repository';
import { TestCasesRepository } from './repositories/test-cases.repository';
import { TestomatLinksRepository } from './repositories/testomat-links.repository';
import { TestomatConnectionRepository } from './repositories/testomat-connection.repository';
import { SuitesService } from './services/suites.service';
import { TestCasesService } from './services/test-cases.service';
import { TestomatImportService } from './services/testomat-import.service';
import { FetchTestomatClient, TestomatClient } from './testomat-client';

/** Phase 1 — suites, test cases, steps, tags and edit history under /projects/:projectId. */
@Module({
  // ProjectsModule → ProjectAccessGuard + ProjectsService; WorkspacesModule → WorkspaceAccessService.
  imports: [ProjectsModule, WorkspacesModule, SecurityModule],
  controllers: [
    SuitesController,
    TestCasesController,
    TestomatImportController,
  ],
  providers: [
    SuitesRepository,
    TestCasesRepository,
    TagsRepository,
    RevisionsRepository,
    TestomatConnectionRepository,
    TestomatLinksRepository,
    SuitesService,
    TestCasesService,
    TestomatImportService,
    ImportEvents,
    { provide: TestomatClient, useClass: FetchTestomatClient },
  ],
  // Requirements (phase 2) creates cases from accepted AI suggestions and checks linked cases exist.
  // Executions runs chosen cases in CI by their Testomat.io test id.
  exports: [
    TestCasesService,
    SuitesService,
    TestomatImportService,
    ImportEvents,
  ],
})
export class TestManagementModule {}
