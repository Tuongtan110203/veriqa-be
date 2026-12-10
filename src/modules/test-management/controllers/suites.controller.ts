import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
import { CreateSuiteDto, UpdateSuiteDto } from '../dto/suites.dto';
import { SuitesService } from '../services/suites.service';
import { TestManagementErrors } from '../test-management.errors';

/** A suite id that isn't a UUID can't exist → same 404 as an unknown one. */
const suiteIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => TestManagementErrors.suiteNotFound(),
});

@ApiTags('suites')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@ApiResponse({
  status: 404,
  description: 'PROJECT_NOT_FOUND (also when not a member)',
})
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/suites')
export class SuitesController {
  constructor(private readonly suites: SuitesService) {}

  @Get()
  @ApiOperation({
    summary:
      'All suites of the project, flat (build the tree from parentId + position)',
  })
  list(@Param('projectId') projectId: string) {
    return this.suites.list(projectId);
  }

  @Post()
  @RequireRole('member')
  @ApiOperation({
    summary: 'Create a suite, optionally inside another (member+)',
  })
  @ApiResponse({ status: 404, description: 'SUITE_NOT_FOUND (parent)' })
  create(@Param('projectId') projectId: string, @Body() dto: CreateSuiteDto) {
    return this.suites.create(projectId, dto);
  }

  @Patch(':suiteId')
  @RequireRole('member')
  @ApiOperation({
    summary: 'Rename, describe, move or reorder a suite (member+)',
  })
  @ApiResponse({ status: 400, description: 'SUITE_CYCLE' })
  @ApiResponse({ status: 404, description: 'SUITE_NOT_FOUND' })
  update(
    @Param('projectId') projectId: string,
    @Param('suiteId', suiteIdPipe) suiteId: string,
    @Body() dto: UpdateSuiteDto,
  ) {
    return this.suites.update(projectId, suiteId, dto);
  }

  @Delete(':suiteId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Delete a suite and its sub-suites (member+). Their test cases are kept, without a suite.',
  })
  @ApiResponse({ status: 404, description: 'SUITE_NOT_FOUND' })
  async remove(
    @Param('projectId') projectId: string,
    @Param('suiteId', suiteIdPipe) suiteId: string,
  ) {
    await this.suites.delete(projectId, suiteId);
  }
}
