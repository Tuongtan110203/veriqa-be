import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { WorkspaceRoleGuard } from '../../workspaces/guards/workspace-role.guard';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import {
  CreateProjectDto,
  ListProjectsQuery,
  UpdateProjectDto,
} from '../dto/projects.dto';
import { ProjectsService } from '../services/projects.service';
import { ProjectAccessGuard } from '../guards/project-access.guard';

/** List / create — scoped by workspace. */
@ApiTags('projects')
@ApiCookieAuth()
@ApiParam({ name: 'workspaceId', format: 'uuid' })
@UseGuards(WorkspaceRoleGuard)
@Controller('workspaces/:workspaceId/projects')
export class WorkspaceProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  @ApiOperation({
    summary:
      'Projects of the workspace (starred first). ?archived=true for the archive, ?q= to search',
  })
  list(
    @CurrentMembership() membership: Membership,
    @Query() query: ListProjectsQuery,
  ) {
    return this.projects.list(membership, {
      q: query.q,
      archived: query.archived ?? false,
    });
  }

  @Post()
  @RequireRole('member')
  @ApiOperation({ summary: 'Create a project (member+)' })
  @ApiResponse({ status: 409, description: 'PROJECT_KEY_TAKEN' })
  create(
    @CurrentMembership() membership: Membership,
    @Body() dto: CreateProjectDto,
  ) {
    return this.projects.create(membership, dto);
  }
}

/** Everything on one project — access checked through the project's workspace. */
@ApiTags('projects')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  @ApiOperation({ summary: 'Project details (any member)' })
  @ApiResponse({
    status: 404,
    description: 'PROJECT_NOT_FOUND (also when not a member)',
  })
  get(
    @CurrentMembership() membership: Membership,
    @Param('projectId') projectId: string,
  ) {
    return this.projects.get(projectId, membership.userId);
  }

  @Patch()
  @RequireRole('member')
  @ApiOperation({ summary: 'Edit a project (member+)' })
  @ApiResponse({ status: 409, description: 'PROJECT_KEY_TAKEN' })
  update(
    @CurrentMembership() membership: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.projects.update(membership, projectId, dto);
  }

  @Post('archive')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiOperation({ summary: 'Archive (member+) — hidden from the active list' })
  archive(
    @CurrentMembership() membership: Membership,
    @Param('projectId') projectId: string,
  ) {
    return this.projects.setArchived(membership, projectId, true);
  }

  @Post('restore')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Restore an archived project — the "Undo" after archiving (member+)',
  })
  restore(
    @CurrentMembership() membership: Membership,
    @Param('projectId') projectId: string,
  ) {
    return this.projects.setArchived(membership, projectId, false);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequireRole('admin')
  @ApiOperation({ summary: 'Delete permanently (admin+)' })
  async remove(@Param('projectId') projectId: string) {
    await this.projects.delete(projectId);
  }

  @Put('star')
  @ApiOperation({ summary: 'Star for me (personal, any member)' })
  star(
    @CurrentMembership() membership: Membership,
    @Param('projectId') projectId: string,
  ) {
    return this.projects.star(membership, projectId, true);
  }

  @Delete('star')
  @ApiOperation({ summary: 'Unstar' })
  unstar(
    @CurrentMembership() membership: Membership,
    @Param('projectId') projectId: string,
  ) {
    return this.projects.star(membership, projectId, false);
  }
}
