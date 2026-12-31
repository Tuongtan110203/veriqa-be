import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { SecurityModule } from '../security/security.module';
import { StorageModule } from '../storage/storage.module';
import { VisualModule } from '../visual/visual.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { BugsController } from './controllers/bugs.controller';
import { JiraImportController } from './controllers/jira-import.controller';
import { FetchJiraClient, JiraClient } from './jira-client';
import { JiraImportRepository } from './repositories/jira-import.repository';
import { JiraImportService } from './services/jira-import.service';
import { BugsRepository } from './repositories/bugs.repository';
import { BugAttachmentsService } from './services/bug-attachments.service';
import { BugsService } from './services/bugs.service';

/** Phase 5 — built-in bug tracking under /projects/:projectId/bugs. */
@Module({
  imports: [
    ProjectsModule,
    WorkspacesModule,
    StorageModule,
    SecurityModule,
    VisualModule,
  ],
  controllers: [BugsController, JiraImportController],
  providers: [
    BugsRepository,
    BugsService,
    BugAttachmentsService,
    JiraImportRepository,
    JiraImportService,
    { provide: JiraClient, useClass: FetchJiraClient },
  ],
  // The explorer (phase 10) reports its findings as bugs.
  exports: [BugsService, BugAttachmentsService, JiraImportService],
})
export class BugsModule {}
