import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { StorageModule } from '../storage/storage.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ResultsController } from './controllers/results.controller';
import { RunsController } from './controllers/runs.controller';
import { AttachmentsRepository } from './repositories/attachments.repository';
import { CommentsRepository } from './repositories/comments.repository';
import { ResultsRepository } from './repositories/results.repository';
import { RunsRepository } from './repositories/runs.repository';
import { EvidenceService } from './services/evidence.service';
import { ReportService } from './services/report.service';
import { ResultsService } from './services/results.service';
import { RunsService } from './services/runs.service';

/** Phase 3 — test runs under /projects/:projectId: manual execution (steps, evidence, comments). */
@Module({
  // ProjectsModule → ProjectAccessGuard; WorkspacesModule → WorkspaceAccessService (assignee check).
  imports: [ProjectsModule, WorkspacesModule, StorageModule],
  controllers: [RunsController, ResultsController],
  providers: [
    RunsRepository,
    ResultsRepository,
    AttachmentsRepository,
    CommentsRepository,
    RunsService,
    ResultsService,
    EvidenceService,
    ReportService,
  ],
})
export class ExecutionsModule {}
