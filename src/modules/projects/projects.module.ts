import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ProjectAccessGuard } from './guards/project-access.guard';
import {
  ProjectsController,
  WorkspaceProjectsController,
} from './controllers/projects.controller';
import { ProjectMembersController } from './controllers/project-members.controller';
import { ProjectQaController } from './controllers/project-qa.controller';
import { ProjectSettingsController } from './controllers/project-settings.controller';
import { ProjectMembersRepository } from './repositories/project-members.repository';
import { ProjectQaRepository } from './repositories/project-qa.repository';
import { ProjectSettingsRepository } from './repositories/project-settings.repository';
import { ProjectMembersService } from './services/project-members.service';
import { ProjectQaService } from './services/project-qa.service';
import { IssueTokensAtRestService } from './services/issue-tokens-at-rest.service';
import { SecurityModule } from '../security/security.module';
import { ProjectSettingsService } from './services/project-settings.service';
import { ProjectsRepository } from './repositories/projects.repository';
import { ProjectsService } from './services/projects.service';

@Module({
  imports: [WorkspacesModule, StorageModule, SecurityModule],
  controllers: [
    WorkspaceProjectsController,
    ProjectsController,
    ProjectMembersController,
    ProjectSettingsController,
    ProjectQaController,
  ],
  providers: [
    ProjectsRepository,
    ProjectMembersRepository,
    ProjectSettingsRepository,
    ProjectQaRepository,
    ProjectsService,
    ProjectMembersService,
    ProjectSettingsService,
    ProjectQaService,
    IssueTokensAtRestService,
    ProjectAccessGuard,
  ],
  // Feature modules under /projects/:projectId/… (test management, …) reuse the guard and project lookup.
  // They must also import WorkspacesModule, which the guard depends on.
  exports: [
    ProjectsService,
    ProjectMembersService,
    ProjectSettingsService,
    ProjectQaService,
    ProjectAccessGuard,
  ],
})
export class ProjectsModule {}
