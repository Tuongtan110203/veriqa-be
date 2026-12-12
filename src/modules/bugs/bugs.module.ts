import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { StorageModule } from '../storage/storage.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { BugsController } from './controllers/bugs.controller';
import { BugsRepository } from './repositories/bugs.repository';
import { BugAttachmentsService } from './services/bug-attachments.service';
import { BugsService } from './services/bugs.service';

/** Phase 5 — built-in bug tracking under /projects/:projectId/bugs. */
@Module({
  imports: [ProjectsModule, WorkspacesModule, StorageModule],
  controllers: [BugsController],
  providers: [BugsRepository, BugsService, BugAttachmentsService],
  // The explorer (phase 10) reports its findings as bugs.
  exports: [BugsService, BugAttachmentsService],
})
export class BugsModule {}
