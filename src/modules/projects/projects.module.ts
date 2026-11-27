import { Module } from '@nestjs/common';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ProjectAccessGuard } from './http/project-access.guard';
import {
  ProjectsController,
  WorkspaceProjectsController,
} from './http/projects.controller';
import { ProjectsRepository } from './projects.repository';
import { ProjectsService } from './projects.service';

@Module({
  imports: [WorkspacesModule],
  controllers: [WorkspaceProjectsController, ProjectsController],
  providers: [ProjectsRepository, ProjectsService, ProjectAccessGuard],
  // Feature modules under /projects/:projectId/… (test management, …) reuse the guard and project lookup.
  // They must also import WorkspacesModule, which the guard depends on.
  exports: [ProjectsService, ProjectAccessGuard],
})
export class ProjectsModule {}
