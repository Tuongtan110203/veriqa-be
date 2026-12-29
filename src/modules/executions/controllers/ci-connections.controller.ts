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
import { CiRunSyncService } from '../services/ci-run-sync.service';
import { CiSelectionService } from '../services/ci-selection.service';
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
  constructor(
    private readonly service: CiConnectionsService,
    private readonly sync: CiRunSyncService,
    private readonly selection: CiSelectionService,
  ) {}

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

  @Get('branches')
  @RequireFeature('integrations')
  @ApiOperation({
    summary: 'List the branches of the connected repository, default first',
  })
  @ApiResponse({ status: 404, description: 'CI_NOT_CONNECTED' })
  @ApiResponse({ status: 502, description: 'GITHUB_API_ERROR' })
  listBranches(@Param('projectId') projectId: string) {
    return this.service.listBranches(projectId);
  }

  @Get('tags')
  @RequireFeature('integrations')
  @ApiOperation({
    summary:
      'Tags to run in CI: those of automated test cases (tests = how many have it) and those runs were started for in the last 90 days (tests = null)',
  })
  listTags(@Param('projectId') projectId: string) {
    return this.selection.tags(projectId);
  }

  @Get('runs')
  @RequireFeature('integrations')
  @ApiOperation({
    summary:
      'List recent GitHub Actions workflow runs for the connected workflow; closes Veriqa runs whose GitHub run is over',
  })
  listRuns(@Param('projectId') projectId: string) {
    return this.sync.listRuns(projectId);
  }

  @Post('trigger')
  @RequireFeature('integrations')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Dispatch the GitHub Actions Playwright workflow, for chosen suites or test cases, for a tag, or as it is (member+)',
  })
  @ApiResponse({
    status: 400,
    description:
      'CI_SELECTION_EMPTY (no automated case) · CI_SELECTION_TOO_LARGE · CI_SELECTION_MIXED (codeTag with suites, tags or test cases) · TESTOMAT_AUTH_FAILED',
  })
  @ApiResponse({
    status: 409,
    description: 'WORKFLOW_INPUT_MISSING (the workflow has no grep input)',
  })
  @ApiResponse({ status: 404, description: 'CI_NOT_CONNECTED' })
  @ApiResponse({ status: 502, description: 'GITHUB_API_ERROR' })
  trigger(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: TriggerCiDto,
  ) {
    return this.selection.trigger(m, projectId, dto);
  }

  @Post('setup-workflow')
  @RequireFeature('integrations')
  @HttpCode(HttpStatus.OK)
  @RequireRole('admin')
  @ApiOperation({
    summary:
      'Open a GitHub Pull Request that adds the Veriqa Playwright workflow; an existing workflow is never changed (admin+)',
  })
  @ApiResponse({
    status: 409,
    description:
      'WORKFLOW_EXISTS (details: path, missing[{ part, code }] = lines to add by hand)',
  })
  @ApiResponse({ status: 404, description: 'CI_NOT_CONNECTED' })
  @ApiResponse({ status: 502, description: 'GITHUB_API_ERROR' })
  setupWorkflow(@Param('projectId') projectId: string) {
    return this.service.setupWorkflowPr(projectId);
  }
}
