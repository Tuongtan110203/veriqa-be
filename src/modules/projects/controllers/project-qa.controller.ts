import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import {
  AttachPlanRunsDto,
  CreateEnvironmentDto,
  CreateSharedStepDto,
  CreateTestPlanDto,
  type IssueProvider,
  ListProjectQaQueryDto,
  PushBugIssueDto,
  UpdateEnvironmentDto,
  UpdateSharedStepDto,
  UpdateTestPlanDto,
  UpsertIssueIntegrationDto,
} from '../dto/project-qa.dto';
import { ProjectAccessGuard } from '../guards/project-access.guard';
import { ProjectQaService } from '../services/project-qa.service';
import { RequireFeature } from '../../workspaces/plan-features';

@ApiTags('Project QA')
@ApiCookieAuth('access_token')
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId')
export class ProjectQaController {
  constructor(private readonly qa: ProjectQaService) {}

  /* ── Test Plans & Milestones ── */

  @Get('test-plans')
  @ApiOperation({ summary: 'List test plans & release readiness' })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  listPlans(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query() query: ListProjectQaQueryDto,
  ) {
    return this.qa.listPlans(projectId, query);
  }

  @Post('test-plans')
  @RequireRole('member')
  @ApiOperation({ summary: 'Create a test plan / milestone' })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  createPlan(
    @CurrentMembership() m: Membership,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CreateTestPlanDto,
  ) {
    return this.qa.createPlan(projectId, m.userId, dto);
  }

  @Patch('test-plans/:planId')
  @RequireRole('member')
  @ApiOperation({ summary: 'Update a test plan' })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiParam({ name: 'planId', format: 'uuid' })
  updatePlan(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('planId', ParseUUIDPipe) planId: string,
    @Body() dto: UpdateTestPlanDto,
  ) {
    return this.qa.updatePlan(projectId, planId, dto);
  }

  @Delete('test-plans/:planId')
  @RequireRole('member')
  @ApiOperation({ summary: 'Delete a test plan' })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiParam({ name: 'planId', format: 'uuid' })
  deletePlan(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('planId', ParseUUIDPipe) planId: string,
  ) {
    return this.qa.deletePlan(projectId, planId);
  }

  @Post('test-plans/:planId/runs')
  @RequireRole('member')
  @ApiOperation({ summary: 'Attach test runs to a test plan' })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiParam({ name: 'planId', format: 'uuid' })
  attachRuns(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('planId', ParseUUIDPipe) planId: string,
    @Body() dto: AttachPlanRunsDto,
  ) {
    return this.qa.attachRunsToPlan(projectId, planId, dto);
  }

  @Delete('test-plans/:planId/runs/:runId')
  @RequireRole('member')
  @ApiOperation({ summary: 'Detach a test run from a test plan' })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiParam({ name: 'planId', format: 'uuid' })
  @ApiParam({ name: 'runId', format: 'uuid' })
  detachRun(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('planId', ParseUUIDPipe) planId: string,
    @Param('runId', ParseUUIDPipe) runId: string,
  ) {
    return this.qa.detachRunFromPlan(projectId, planId, runId);
  }

  /* ── Shared Steps ── */

  @Get('shared-steps')
  @ApiOperation({ summary: 'List reusable shared steps' })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  listSharedSteps(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query() query: ListProjectQaQueryDto,
  ) {
    return this.qa.listSharedSteps(projectId, query);
  }

  @Post('shared-steps')
  @RequireRole('member')
  @ApiOperation({ summary: 'Create a reusable shared step block' })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  createSharedStep(
    @CurrentMembership() m: Membership,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CreateSharedStepDto,
  ) {
    return this.qa.createSharedStep(projectId, m.userId, dto);
  }

  @Patch('shared-steps/:stepId')
  @RequireRole('member')
  @ApiOperation({ summary: 'Update a shared step block' })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiParam({ name: 'stepId', format: 'uuid' })
  updateSharedStep(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('stepId', ParseUUIDPipe) stepId: string,
    @Body() dto: UpdateSharedStepDto,
  ) {
    return this.qa.updateSharedStep(projectId, stepId, dto);
  }

  @Delete('shared-steps/:stepId')
  @RequireRole('member')
  @ApiOperation({ summary: 'Delete a shared step block' })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiParam({ name: 'stepId', format: 'uuid' })
  deleteSharedStep(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('stepId', ParseUUIDPipe) stepId: string,
  ) {
    return this.qa.deleteSharedStep(projectId, stepId);
  }

  /* ── Project Environments ── */

  @Get('environments')
  @ApiOperation({ summary: 'List project environments & matrix presets' })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  listEnvironments(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.qa.listEnvironments(projectId);
  }

  @Post('environments')
  @RequireRole('member')
  @ApiOperation({ summary: 'Create a project environment preset' })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  createEnvironment(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CreateEnvironmentDto,
  ) {
    return this.qa.createEnvironment(projectId, dto);
  }

  @Patch('environments/:envId')
  @RequireRole('member')
  @ApiOperation({ summary: 'Update a project environment preset' })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiParam({ name: 'envId', format: 'uuid' })
  updateEnvironment(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('envId', ParseUUIDPipe) envId: string,
    @Body() dto: UpdateEnvironmentDto,
  ) {
    return this.qa.updateEnvironment(projectId, envId, dto);
  }

  @Delete('environments/:envId')
  @RequireRole('member')
  @ApiOperation({ summary: 'Delete a project environment preset' })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiParam({ name: 'envId', format: 'uuid' })
  deleteEnvironment(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('envId', ParseUUIDPipe) envId: string,
  ) {
    return this.qa.deleteEnvironment(projectId, envId);
  }

  /* ── Issue Integrations (Jira / Linear) ── */

  @Get('issue-integrations')
  @ApiOperation({ summary: 'List Jira / Linear integrations for project' })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  listIssueIntegrations(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.qa.listIssueIntegrations(projectId);
  }

  @Put('issue-integrations')
  @RequireFeature('integrations')
  @RequireRole('admin')
  @ApiOperation({
    summary: 'Configure Jira or Linear integration',
    description:
      'For Jira, use the site origin as baseUrl (without /jira/...) and make sure the target Jira project has an issue type named exactly "Bug" enabled (Project settings → Work types / Issue types → Add → Bug), otherwise pushing bugs fails with "Specify a valid issue type".',
  })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  upsertIssueIntegration(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: UpsertIssueIntegrationDto,
  ) {
    return this.qa.upsertIssueIntegration(projectId, dto);
  }

  @Delete('issue-integrations/:provider')
  @RequireRole('admin')
  @ApiOperation({ summary: 'Remove Jira or Linear integration' })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiParam({ name: 'provider', enum: ['jira', 'linear'] })
  deleteIssueIntegration(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('provider') provider: IssueProvider,
  ) {
    return this.qa.deleteIssueIntegration(projectId, provider);
  }

  @Post('bugs/:bugId/push-issue')
  @RequireFeature('integrations')
  @RequireRole('member')
  @ApiOperation({
    summary: 'Push a Veriqa bug to Jira or Linear',
    description:
      'Creates a Jira issue with issuetype "Bug" (or a Linear issue). The target Jira project must have the "Bug" issue type enabled.',
  })
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiParam({ name: 'bugId', format: 'uuid' })
  @ApiResponse({ status: 409, description: 'BUG_ALREADY_LINKED' })
  pushBugToIssue(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('bugId', ParseUUIDPipe) bugId: string,
    @Body() dto: PushBugIssueDto,
  ) {
    return this.qa.pushBugToIssue(projectId, bugId, dto.provider);
  }
}
