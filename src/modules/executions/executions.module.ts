import { Module } from '@nestjs/common';
import { ApiTokensModule } from '../api-tokens/api-tokens.module';
import { FailureAnalysisModule } from '../failure-analysis/failure-analysis.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { ProjectsModule } from '../projects/projects.module';
import { SecurityModule } from '../security/security.module';
import { StorageModule } from '../storage/storage.module';
import { TestManagementModule } from '../test-management/test-management.module';
import { VisualModule } from '../visual/visual.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { CiConnectionsController } from './controllers/ci-connections.controller';
import {
  GithubConnectionController,
  GithubOAuthController,
} from './controllers/github-connection.controller';
import { EvidenceUploadsController } from './controllers/evidence-uploads.controller';
import { IngestController } from './controllers/ingest.controller';
import { JunitIngestController } from './controllers/junit-ingest.controller';
import { ResultsController } from './controllers/results.controller';
import { RunGroupsController } from './controllers/run-groups.controller';
import {
  PublicRunsController,
  RunsController,
} from './controllers/runs.controller';
import { EvidenceUploadGuard } from './guards/evidence-upload.guard';
import { FetchGithubCiClient, GithubCiClient } from './github-ci-client';
import { RunEvents } from './run-events';
import { AttachmentsRepository } from './repositories/attachments.repository';
import { CiConnectionsRepository } from './repositories/ci-connections.repository';
import { CiSelectionRepository } from './repositories/ci-selection.repository';
import { CommentsRepository } from './repositories/comments.repository';
import { ResultsRepository } from './repositories/results.repository';
import { RunGroupsRepository } from './repositories/run-groups.repository';
import { RunActivityRepository } from './repositories/run-activity.repository';
import { RunsRepository } from './repositories/runs.repository';
import { WorkspaceGithubRepository } from './repositories/workspace-github.repository';
import { CiConnectionsService } from './services/ci-connections.service';
import { CiSelectionService } from './services/ci-selection.service';
import { CaseCoverageRepository } from './repositories/case-coverage.repository';
import { CaseCoverageService } from './services/case-coverage.service';
import { EvidenceService } from './services/evidence.service';
import { EvidenceUploadsService } from './services/evidence-uploads.service';
import { GithubConnectionService } from './services/github-connection.service';
import { CiRunSyncService } from './services/ci-run-sync.service';
import { IngestService } from './services/ingest.service';
import { JunitImportService } from './services/junit-import.service';
import { ReportService } from './services/report.service';
import { ResultLinkingService } from './services/result-linking.service';
import { ResultsService } from './services/results.service';
import { RunGroupsService } from './services/run-groups.service';
import { RunsService } from './services/runs.service';

/** Phase 3 — test runs under /projects/:projectId (manual 3a, GitHub CI & ingest 3b). */
@Module({
  imports: [
    ProjectsModule,
    WorkspacesModule,
    StorageModule,
    ApiTokensModule,
    SecurityModule,
    FailureAnalysisModule,
    IntegrationsModule,
    VisualModule,
    TestManagementModule,
  ],
  controllers: [
    RunsController,
    RunGroupsController,
    PublicRunsController,
    ResultsController,
    EvidenceUploadsController,
    IngestController,
    JunitIngestController,
    CiConnectionsController,
    GithubConnectionController,
    GithubOAuthController,
  ],
  providers: [
    RunEvents,
    RunActivityRepository,
    RunsRepository,
    RunGroupsRepository,
    ResultsRepository,
    AttachmentsRepository,
    CommentsRepository,
    CiConnectionsRepository,
    WorkspaceGithubRepository,
    RunsService,
    RunGroupsService,
    ResultsService,
    EvidenceService,
    EvidenceUploadsService,
    EvidenceUploadGuard,
    ReportService,
    IngestService,
    CiRunSyncService,
    JunitImportService,
    CaseCoverageRepository,
    CaseCoverageService,
    CiConnectionsService,
    CiSelectionRepository,
    CiSelectionService,
    ResultLinkingService,
    GithubConnectionService,
    { provide: GithubCiClient, useClass: FetchGithubCiClient },
  ],
  // The MCP server (phase 5) reads runs/results and triggers CI.
  exports: [
    RunsService,
    RunGroupsService,
    ResultsService,
    EvidenceService,
    EvidenceUploadsService,
    CiConnectionsService,
    CiSelectionService,
    CaseCoverageService,
    JunitImportService,
    RunEvents,
  ],
})
export class ExecutionsModule {}
