import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { SuitesController } from './http/suites.controller';
import { TestCasesController } from './http/test-cases.controller';
import { RevisionsRepository } from './repositories/revisions.repository';
import { SuitesRepository } from './repositories/suites.repository';
import { TagsRepository } from './repositories/tags.repository';
import { TestCasesRepository } from './repositories/test-cases.repository';
import { SuitesService } from './services/suites.service';
import { TestCasesService } from './services/test-cases.service';

/** Phase 1 — suites, test cases, steps, tags and edit history under /projects/:projectId. */
@Module({
  // ProjectsModule → ProjectAccessGuard + ProjectsService; WorkspacesModule → WorkspaceAccessService.
  imports: [ProjectsModule, WorkspacesModule],
  controllers: [SuitesController, TestCasesController],
  providers: [
    SuitesRepository,
    TestCasesRepository,
    TagsRepository,
    RevisionsRepository,
    SuitesService,
    TestCasesService,
  ],
})
export class TestManagementModule {}
