import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import { SetProjectRoleDto } from '../dto/project-members.dto';
import { ProjectAccessGuard } from '../guards/project-access.guard';
import { ProjectErrors } from '../projects.errors';
import { ProjectMembersService } from '../services/project-members.service';
import { RequireFeature } from '../../workspaces/plan-features';

@ApiTags('projects')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@ApiResponse({ status: 404, description: 'PROJECT_NOT_FOUND' })
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/members')
export class ProjectMembersController {
  constructor(private readonly members: ProjectMembersService) {}

  @Get()
  @ApiOperation({ summary: 'Workspace members and their role in this project' })
  list(@Param('projectId') projectId: string) {
    return this.members.list(projectId);
  }

  @Put(':userId')
  @RequireFeature('projectRoles')
  @RequireRole('admin')
  @ApiParam({ name: 'userId', format: 'uuid' })
  @ApiOperation({
    summary: 'Give a member or viewer another role here (workspace admin+)',
  })
  @ApiResponse({ status: 403, description: 'INSUFFICIENT_ROLE' })
  @ApiResponse({ status: 404, description: 'PROJECT_MEMBER_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'PROJECT_ROLE_FIXED' })
  setRole(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param(
      'userId',
      new ParseUUIDPipe({
        exceptionFactory: () => ProjectErrors.memberNotFound(),
      }),
    )
    userId: string,
    @Body() dto: SetProjectRoleDto,
  ) {
    return this.members.setRole(m, projectId, userId, dto.role);
  }
}
