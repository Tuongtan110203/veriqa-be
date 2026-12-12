import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ProjectAccessGuard } from './guards/project-access.guard';
import {
  ProjectsController,
  WorkspaceProjectsController,
} from './controllers/projects.controller';
import { ProjectsRepository } from './repositories/projects.repository';
import { ProjectsService } from './services/projects.service';

@Module({
  imports: [WorkspacesModule, StorageModule],
  controllers: [WorkspaceProjectsController, ProjectsController],
  providers: [ProjectsRepository, ProjectsService, ProjectAccessGuard],
  // Feature modules under /projects/:projectId/… (test management, …) reuse the guard and project lookup.
  // They must also import WorkspacesModule, which the guard depends on.
  exports: [ProjectsService, ProjectAccessGuard],
})
export class ProjectsModule {}
