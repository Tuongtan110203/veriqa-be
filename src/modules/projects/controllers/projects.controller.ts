import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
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
import {
  MAX_PROJECT_AVATAR_BYTES,
  ProjectsService,
  type UploadedAvatarFile,
} from '../services/projects.service';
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
  async remove(
    @CurrentMembership() membership: Membership,
    @Param('projectId') projectId: string,
  ) {
    await this.projects.delete(membership, projectId);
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

  @Post('avatar')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_PROJECT_AVATAR_BYTES } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOperation({ summary: 'Upload project image/logo (member+, max 5 MB)' })
  uploadAvatar(
    @CurrentMembership() membership: Membership,
    @Param('projectId') projectId: string,
    @UploadedFile() file: UploadedAvatarFile | undefined,
  ) {
    return this.projects.uploadAvatar(membership, projectId, file);
  }

  @Get('avatar')
  @Header('Cache-Control', 'private, max-age=3600')
  @ApiOperation({ summary: 'Stream project image/logo (any member)' })
  async getAvatar(@Param('projectId') projectId: string) {
    const f = await this.projects.getAvatar(projectId);
    return new StreamableFile(f.stream, {
      type: f.type,
      length: f.length,
    });
  }

  @Delete('avatar')
  @RequireRole('member')
  @ApiOperation({ summary: 'Remove project image/logo (member+)' })
  removeAvatar(
    @CurrentMembership() membership: Membership,
    @Param('projectId') projectId: string,
  ) {
    return this.projects.removeAvatar(membership, projectId);
  }
}
