import {
  Body,
  Controller,
  Delete,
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
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import { TriggerCiDto, UpsertCiConnectionDto } from '../dto/ci-connection.dto';
import { CiConnectionsService } from '../services/ci-connections.service';
import { RequireFeature } from '../../workspaces/plan-features';

@ApiTags('runs')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@ApiResponse({
  status: 404,
  description: 'PROJECT_NOT_FOUND (also when not a member)',
})
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/ci-connection')
export class CiConnectionsController {
  constructor(private readonly service: CiConnectionsService) {}

  @Get()
  @ApiOperation({
    summary: 'Get GitHub Actions CI connection for this project (any member)',
  })
  get(@Param('projectId') projectId: string) {
    return this.service.get(projectId);
  }

  @Put()
  @RequireFeature('integrations')
  @RequireRole('admin')
  @ApiOperation({
    summary: 'Connect or update GitHub Actions repository & workflow (admin+)',
  })
  @ApiResponse({ status: 400, description: 'CI_TOKEN_REQUIRED' })
  @ApiResponse({ status: 502, description: 'GITHUB_API_ERROR' })
  upsert(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: UpsertCiConnectionDto,
  ) {
    return this.service.upsert(m, projectId, dto);
  }

  @Delete()
  @RequireRole('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Disconnect GitHub Actions CI (admin+)' })
  @ApiResponse({ status: 404, description: 'CI_NOT_CONNECTED' })
  remove(@Param('projectId') projectId: string) {
    return this.service.remove(projectId);
  }

  @Get('workflows')
  @RequireFeature('integrations')
  @ApiOperation({
    summary: 'List GitHub Actions workflows in the connected repository',
  })
  listWorkflows(@Param('projectId') projectId: string) {
    return this.service.listWorkflows(projectId);
  }

  @Get('runs')
  @RequireFeature('integrations')
  @ApiOperation({
    summary:
      'List recent GitHub Actions workflow runs for the connected workflow',
  })
  listRuns(@Param('projectId') projectId: string) {
    return this.service.listRuns(projectId);
  }

  @Post('trigger')
  @RequireFeature('integrations')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiOperation({
    summary: 'Dispatch the GitHub Actions Playwright workflow (member+)',
  })
  @ApiResponse({ status: 404, description: 'CI_NOT_CONNECTED' })
  @ApiResponse({ status: 502, description: 'GITHUB_API_ERROR' })
  trigger(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: TriggerCiDto,
  ) {
    return this.service.trigger(projectId, dto, m.userId);
  }

  @Post('setup-workflow')
  @RequireFeature('integrations')
  @HttpCode(HttpStatus.OK)
  @RequireRole('admin')
  @ApiOperation({
    summary:
      'Open a GitHub Pull Request adding/updating the Veriqa Playwright workflow (admin+)',
  })
  @ApiResponse({ status: 404, description: 'CI_NOT_CONNECTED' })
  @ApiResponse({ status: 502, description: 'GITHUB_API_ERROR' })
  setupWorkflow(@Param('projectId') projectId: string) {
    return this.service.setupWorkflowPr(projectId);
  }
}
