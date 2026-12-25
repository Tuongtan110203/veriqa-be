import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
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
import { RequireFeature } from '../../workspaces/plan-features';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import { SaveTestReportDto } from '../dto/test-schedules.dto';
import { TestReportService } from '../services/test-report.service';

@ApiTags('test-schedules')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@ApiResponse({ status: 403, description: 'PLAN_FEATURE_REQUIRED (writes)' })
@ApiResponse({ status: 404, description: 'PROJECT_NOT_FOUND' })
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/test-report')
export class TestReportController {
  constructor(private readonly reports: TestReportService) {}

  @Get()
  @ApiOperation({
    summary: 'When and to whom the test report of this project is sent',
  })
  get(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
  ) {
    return this.reports.get(m, projectId);
  }

  @Put()
  @RequireFeature('integrations')
  @RequireRole('member')
  @ApiOperation({ summary: 'Set up the test report (member+)' })
  @ApiResponse({
    status: 400,
    description: 'TEST_REPORT_NO_RECIPIENT · TEST_REPORT_RECIPIENT_NOT_MEMBER',
  })
  @ApiResponse({ status: 404, description: 'SLACK_NOT_CONNECTED' })
  save(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: SaveTestReportDto,
  ) {
    return this.reports.save(m, projectId, dto);
  }

  @Get('preview')
  @ApiOperation({ summary: 'What a report sent now would say (any member)' })
  preview(@Param('projectId') projectId: string) {
    return this.reports.preview(projectId);
  }

  @Post('send-test')
  @RequireFeature('integrations')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Email the report to yourself now (member+)' })
  sendTest(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
  ) {
    return this.reports.sendTest(m, projectId);
  }
}
