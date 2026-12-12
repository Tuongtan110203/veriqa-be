import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { WorkspaceRoleGuard } from '../../workspaces/guards/workspace-role.guard';
import { AnalyticsOverviewQuery } from '../dto/analytics.dto';
import { AnalyticsService } from '../services/analytics.service';

@ApiTags('analytics')
@ApiCookieAuth()
@ApiParam({ name: 'workspaceId', format: 'uuid' })
@UseGuards(WorkspaceRoleGuard)
@Controller('workspaces/:workspaceId/analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('overview')
  @ApiOperation({
    summary:
      'Workspace dashboard & analytics metrics from real test cases and runs (any member)',
  })
  @ApiResponse({ status: 404, description: 'PROJECT_NOT_FOUND' })
  overview(
    @Param('workspaceId') workspaceId: string,
    @Query() q: AnalyticsOverviewQuery,
  ) {
    return this.analytics.overview(workspaceId, q);
  }
}
