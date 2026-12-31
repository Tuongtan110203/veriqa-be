import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
import { ProjectAccessGuard } from '../../projects/guards/project-access.guard';
import { RequireRole } from '../../workspaces/roles';
import {
  CreateRunGroupDto,
  RunGroupsFromSuitesDto,
  UpdateRunGroupDto,
} from '../dto/run-groups.dto';
import { ExecutionErrors } from '../executions.errors';
import { RunGroupsService } from '../services/run-groups.service';

const groupIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => ExecutionErrors.runGroupNotFound(),
});

@ApiTags('runs')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/run-groups')
export class RunGroupsController {
  constructor(private readonly groups: RunGroupsService) {}

  @Get()
  @ApiOperation({ summary: 'List run groups and subgroups for a project' })
  list(
    @Param('projectId') projectId: string,
    @Query('kind') kind?: 'manual' | 'automated',
  ) {
    const validKind =
      kind === 'manual' || kind === 'automated' ? kind : undefined;
    return this.groups.list(projectId, validKind);
  }

  @Post()
  @RequireRole('member')
  @ApiOperation({ summary: 'Create a run group or subgroup (member+)' })
  create(
    @Param('projectId') projectId: string,
    @Body() dto: CreateRunGroupDto,
  ) {
    return this.groups.create(projectId, dto);
  }

  @Post('from-suites')
  @RequireRole('member')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Create groups and subgroups after the test suites (member+). Suites that have a group keep it, so it can be repeated',
  })
  @ApiResponse({ status: 404, description: 'SUITE_NOT_FOUND' })
  fromSuites(
    @Param('projectId') projectId: string,
    @Body() dto: RunGroupsFromSuitesDto,
  ) {
    return this.groups.fromSuites(projectId, dto);
  }

  @Patch(':groupId')
  @RequireRole('member')
  @ApiOperation({ summary: 'Rename, reorder, or move a run group (member+)' })
  update(
    @Param('projectId') projectId: string,
    @Param('groupId', groupIdPipe) groupId: string,
    @Body() dto: UpdateRunGroupDto,
  ) {
    return this.groups.update(projectId, groupId, dto);
  }

  @Delete(':groupId')
  @RequireRole('member')
  @ApiOperation({
    summary: 'Delete a run group and its subgroups (runs remain ungrouped)',
  })
  remove(
    @Param('projectId') projectId: string,
    @Param('groupId', groupIdPipe) groupId: string,
  ) {
    return this.groups.remove(projectId, groupId);
  }
}
