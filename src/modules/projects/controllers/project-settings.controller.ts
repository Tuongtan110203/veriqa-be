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
  ApiTags,
} from '@nestjs/swagger';
import { RequireRole } from '../../workspaces/roles';
import { UpdateCustomStatusesDto } from '../dto/project-settings.dto';
import { ProjectAccessGuard } from '../guards/project-access.guard';
import { ProjectSettingsService } from '../services/project-settings.service';

@ApiTags('Project Settings')
@ApiCookieAuth('access_token')
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId')
export class ProjectSettingsController {
  constructor(private readonly settings: ProjectSettingsService) {}

  @Get('custom-statuses')
  @ApiOperation({ summary: 'Get project custom statuses grouped by outcome' })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  getCustomStatuses(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.settings.getCustomStatuses(projectId);
  }

  @Put('custom-statuses')
  @RequireRole('member')
  @ApiOperation({ summary: 'Replace project custom statuses' })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  setCustomStatuses(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: UpdateCustomStatusesDto,
  ) {
    return this.settings.setCustomStatuses(projectId, dto);
  }
}
