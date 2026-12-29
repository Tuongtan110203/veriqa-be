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
import { RequireFeature } from '../../workspaces/plan-features';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import {
  CreateTestScheduleDto,
  UpdateTestScheduleDto,
} from '../dto/test-schedules.dto';
import { TestSchedulesService } from '../services/test-schedules.service';
import { TestScheduleErrors } from '../test-schedules.errors';

const idPipe = new ParseUUIDPipe({
  exceptionFactory: () => TestScheduleErrors.notFound(),
});

@ApiTags('test-schedules')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@ApiResponse({ status: 403, description: 'PLAN_FEATURE_REQUIRED (writes)' })
@ApiResponse({ status: 404, description: 'PROJECT_NOT_FOUND' })
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/test-schedules')
export class TestSchedulesController {
  constructor(private readonly schedules: TestSchedulesService) {}

  @Get()
  @ApiOperation({
    summary: 'When the automated tests of this project start on their own',
  })
  list(@Param('projectId') projectId: string) {
    return this.schedules.list(projectId);
  }

  @Post()
  @RequireFeature('integrations')
  @RequireRole('member')
  @ApiOperation({
    summary: 'Start the GitHub workflow at set times (member+)',
  })
  @ApiResponse({
    status: 400,
    description: 'TEST_SCHEDULE_ONE_SELECTION · TEST_SCHEDULE_SUITE_NOT_FOUND',
  })
  @ApiResponse({ status: 404, description: 'CI_NOT_CONNECTED' })
  @ApiResponse({ status: 409, description: 'TEST_SCHEDULE_LIMIT' })
  create(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: CreateTestScheduleDto,
  ) {
    return this.schedules.create(m, projectId, dto);
  }

  @Patch(':id')
  @RequireFeature('integrations')
  @RequireRole('member')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({ summary: 'Change a schedule or switch it off (member+)' })
  @ApiResponse({
    status: 400,
    description: 'TEST_SCHEDULE_ONE_SELECTION · TEST_SCHEDULE_SUITE_NOT_FOUND',
  })
  @ApiResponse({ status: 404, description: 'TEST_SCHEDULE_NOT_FOUND' })
  update(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('id', idPipe) id: string,
    @Body() dto: UpdateTestScheduleDto,
  ) {
    return this.schedules.update(m, projectId, id, dto);
  }

  // open on every plan: cleaning up after a downgrade
  @Delete(':id')
  @RequireRole('member')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({ summary: 'Delete a schedule (member+)' })
  @ApiResponse({ status: 404, description: 'TEST_SCHEDULE_NOT_FOUND' })
  async remove(
    @Param('projectId') projectId: string,
    @Param('id', idPipe) id: string,
  ) {
    await this.schedules.remove(projectId, id);
  }

  @Post(':id/run')
  @RequireFeature('integrations')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOperation({ summary: 'Start the run of a schedule now (member+)' })
  @ApiResponse({
    status: 400,
    description: 'CI_SELECTION_EMPTY · CI_SELECTION_TOO_LARGE',
  })
  @ApiResponse({ status: 409, description: 'WORKFLOW_INPUT_MISSING' })
  @ApiResponse({
    status: 404,
    description: 'TEST_SCHEDULE_NOT_FOUND · CI_NOT_CONNECTED',
  })
  @ApiResponse({ status: 502, description: 'GITHUB_API_ERROR' })
  runNow(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('id', idPipe) id: string,
  ) {
    return this.schedules.runNow(m, projectId, id);
  }
}
