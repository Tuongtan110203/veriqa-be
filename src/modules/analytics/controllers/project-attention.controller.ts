import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { type AuthUser, CurrentUser } from '../../../common/auth.decorators';
import { ProjectAccessGuard } from '../../projects/guards/project-access.guard';
import { ProjectAttentionService } from '../services/project-attention.service';

@ApiTags('analytics')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/attention')
export class ProjectAttentionController {
  constructor(private readonly attention: ProjectAttentionService) {}

  @Get()
  @ApiOperation({
    summary:
      'Project Overview: open bugs, my tests and bugs, most failing tests (30 days), requirement coverage (any member)',
  })
  @ApiResponse({ status: 404, description: 'PROJECT_NOT_FOUND' })
  get(@Param('projectId') projectId: string, @CurrentUser() user: AuthUser) {
    return this.attention.attention(projectId, user.id);
  }
}
