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
import { ProjectAccessGuard } from '../../projects/guards/project-access.guard';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import {
  CreateTargetDto,
  SaveLoginDto,
  ScheduleDto,
  UpdateTargetDto,
} from '../dto/site.dto';
import { VisualScheduleService } from '../services/visual-schedule.service';
import { VisualCheckService } from '../services/visual-check.service';
import { VisualSiteService } from '../services/visual-site.service';
import { VisualErrors } from '../visual.errors';
import { RequireFeature } from '../../workspaces/plan-features';

const targetId = new ParseUUIDPipe({
  exceptionFactory: () => VisualErrors.targetNotFound(),
});
const checkId = new ParseUUIDPipe({
  exceptionFactory: () => VisualErrors.checkNotFound(),
});

/** Declared before VisualController: `site` must not be read as a screenshot id. */
@ApiTags('visual')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@UseGuards(ProjectAccessGuard)
@RequireFeature('visualRegression')
@Controller('projects/:projectId/visual/site')
export class VisualSiteController {
  constructor(
    private readonly site: VisualSiteService,
    private readonly checks: VisualCheckService,
    private readonly schedules: VisualScheduleService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Pages watched and the sign-in, without the password (any member)',
  })
  get(@Param('projectId') projectId: string) {
    return this.site.get(projectId);
  }

  @Put('schedule')
  @RequireRole('member')
  @ApiOperation({
    summary: 'Check the website on a timer, or stop doing so (member+)',
  })
  @ApiResponse({ status: 409, description: 'VISUAL_HOURLY_TOO_MANY_PAGES' })
  async schedule(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: ScheduleDto,
  ) {
    await this.schedules.set(projectId, m.userId, dto.every);
    return this.site.get(projectId);
  }

  @Put('login')
  @RequireRole('admin')
  @ApiOperation({ summary: 'Save the test account used to sign in (admin+)' })
  @ApiResponse({
    status: 400,
    description: 'VISUAL_URL_NOT_ALLOWED · VISUAL_PASSWORD_REQUIRED',
  })
  saveLogin(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: SaveLoginDto,
  ) {
    return this.site.saveLogin(m, projectId, dto);
  }

  @Post('login/test')
  @RequireRole('admin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Try the saved sign-in without capturing anything (admin+)',
  })
  @ApiResponse({
    status: 409,
    description: 'VISUAL_NO_LOGIN',
  })
  @ApiResponse({ status: 422, description: 'VISUAL_LOGIN_FAILED' })
  @ApiResponse({ status: 429, description: 'VISUAL_BUSY' })
  testLogin(@Param('projectId') projectId: string) {
    return this.checks.testLogin(projectId);
  }

  @Delete('login')
  @RequireRole('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Forget the saved account (admin+)' })
  deleteLogin(@Param('projectId') projectId: string) {
    return this.site.deleteLogin(projectId);
  }

  @Post('targets')
  @RequireRole('member')
  @ApiOperation({ summary: 'Watch another page (member+)' })
  @ApiResponse({
    status: 400,
    description: 'VISUAL_URL_NOT_ALLOWED · VISUAL_TOO_MANY_TARGETS',
  })
  @ApiResponse({
    status: 409,
    description: 'VISUAL_TARGET_NAME_TAKEN · VISUAL_HOURLY_TOO_MANY_PAGES',
  })
  addTarget(
    @Param('projectId') projectId: string,
    @Body() dto: CreateTargetDto,
  ) {
    return this.site.addTarget(projectId, dto);
  }

  @Patch('targets/:id')
  @RequireRole('member')
  @ApiOperation({ summary: 'Change a watched page (member+)' })
  @ApiResponse({ status: 404, description: 'VISUAL_TARGET_NOT_FOUND' })
  updateTarget(
    @Param('projectId') projectId: string,
    @Param('id', targetId) id: string,
    @Body() dto: UpdateTargetDto,
  ) {
    return this.site.updateTarget(projectId, id, dto);
  }

  @Delete('targets/:id')
  @RequireRole('member')
  @ApiOperation({ summary: 'Stop watching a page (member+)' })
  deleteTarget(
    @Param('projectId') projectId: string,
    @Param('id', targetId) id: string,
  ) {
    return this.site.deleteTarget(projectId, id);
  }

  @Get('checks')
  @ApiOperation({ summary: 'The latest checks (any member)' })
  list(@Param('projectId') projectId: string) {
    return this.checks.list(projectId);
  }

  @Post('checks')
  @RequireRole('member')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Check now: capture every page and compare (member+)',
  })
  @ApiResponse({
    status: 409,
    description: 'VISUAL_NO_TARGETS · VISUAL_CHECK_RUNNING',
  })
  start(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
  ) {
    return this.checks.start(m, projectId);
  }

  @Get('checks/:id')
  @ApiOperation({ summary: 'Progress and outcome of a check (any member)' })
  @ApiResponse({ status: 404, description: 'VISUAL_CHECK_NOT_FOUND' })
  check(
    @Param('projectId') projectId: string,
    @Param('id', checkId) id: string,
  ) {
    return this.checks.get(projectId, id);
  }

  @Post('checks/:id/approve-new')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Approve every page of the check that has no baseline yet',
  })
  approveNew(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('id', checkId) id: string,
  ) {
    return this.checks.approveNew(m, projectId, id);
  }
}
