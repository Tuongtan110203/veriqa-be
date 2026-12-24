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
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ProjectAccessGuard } from '../../projects/guards/project-access.guard';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import { JoinChangeSetDto } from '../dto/change-set.dto';
import { UpdatePrSettingsDto } from '../dto/pr-settings.dto';
import { PrErrors } from '../pr-impact.errors';
import { ChangeSetsService } from '../services/change-sets.service';
import { PrActionsService } from '../services/pr-actions.service';
import { PrWebhookService } from '../services/pr-webhook.service';
import { PrImpactService } from '../services/pr-impact.service';
import { PrProposalsService } from '../services/pr-proposals.service';
import { PrSettingsService } from '../services/pr-settings.service';
import { RequireFeature } from '../../workspaces/plan-features';

const proposalId = new ParseUUIDPipe({
  exceptionFactory: () => PrErrors.proposalNotFound(),
});
const prId = new ParseUUIDPipe({ exceptionFactory: () => PrErrors.notFound() });

@ApiTags('pull-requests')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@ApiResponse({ status: 404, description: 'PR_NOT_FOUND' })
@UseGuards(ProjectAccessGuard)
@RequireFeature('prImpact')
@Controller('projects/:projectId/pull-requests')
export class PrImpactController {
  constructor(
    private readonly prs: PrImpactService,
    private readonly webhooks: PrWebhookService,
    private readonly proposals: PrProposalsService,
    private readonly actions: PrActionsService,
    private readonly changeSets: ChangeSetsService,
    private readonly settings: PrSettingsService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Pull requests of the connected repository (any member)',
  })
  @ApiQuery({ name: 'state', enum: ['open', 'all'], required: false })
  list(@Param('projectId') projectId: string, @Query('state') state?: string) {
    return this.prs.list(projectId, state !== 'all');
  }

  @Post('sync')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Fetch the open pull requests from GitHub (member+)',
  })
  @ApiResponse({ status: 409, description: 'PR_REPO_NOT_CONNECTED' })
  @ApiResponse({ status: 502, description: 'PR_GITHUB_FAILED' })
  sync(@Param('projectId') projectId: string) {
    return this.prs.sync(projectId);
  }

  @Get('webhook')
  @RequireRole('admin')
  @ApiOperation({ summary: 'Is GitHub set up to call Veriqa (admin+)' })
  webhook(@Param('projectId') projectId: string) {
    return this.webhooks.get(projectId);
  }

  @Post('webhook')
  @RequireRole('admin')
  @ApiOperation({ summary: 'Create the webhook secret, shown once (admin+)' })
  enableWebhook(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
  ) {
    return this.webhooks.enable(projectId, m.userId);
  }

  @Delete('webhook')
  @RequireRole('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Stop accepting calls from GitHub (admin+)' })
  disableWebhook(@Param('projectId') projectId: string) {
    return this.webhooks.disable(projectId);
  }

  @Get('settings')
  @ApiOperation({
    summary:
      'PR Impact settings of the project: whether "veriqa/impact" may block a merge (any member)',
  })
  getSettings(@Param('projectId') projectId: string) {
    return this.settings.get(projectId);
  }

  @Patch('settings')
  @RequireRole('admin')
  @ApiOperation({ summary: 'Change the PR Impact settings (admin+)' })
  @ApiResponse({ status: 400, description: 'VALIDATION_FAILED' })
  @ApiResponse({ status: 403, description: 'FORBIDDEN (below admin)' })
  updateSettings(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: UpdatePrSettingsDto,
  ) {
    return this.settings.update(projectId, m.userId, dto);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'One pull request with its latest analysis (any member)',
  })
  get(@Param('projectId') projectId: string, @Param('id', prId) id: string) {
    return this.prs.get(projectId, id);
  }

  @Post(':id/analyze')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Work out risk and affected tests from the changed files (member+). With background=true it answers at once with analyzing: true; the result arrives on the pull request.',
  })
  @ApiQuery({ name: 'background', required: false, type: Boolean })
  analyze(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('id', prId) id: string,
    @Query('background') background?: string,
  ) {
    return background === 'true'
      ? this.prs.analyzeInBackground(m, projectId, id)
      : this.prs.tracked(projectId, id, () =>
          this.prs.analyze(m, projectId, id),
        );
  }

  @Post(':id/proposed/accept-all')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Add every proposed test to the project as a draft tagged "new" (member+)',
  })
  @ApiResponse({ status: 409, description: 'PR_NOT_ANALYZED' })
  acceptAll(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('id', prId) id: string,
  ) {
    return this.proposals.acceptAll(m, projectId, id);
  }

  @Post(':id/proposed/:proposedId/accept')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Add one proposed test to the project (member+)' })
  @ApiResponse({ status: 404, description: 'PR_PROPOSAL_NOT_FOUND' })
  accept(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('id', prId) id: string,
    @Param('proposedId', proposalId) proposed: string,
  ) {
    return this.proposals.accept(m, projectId, id, proposed);
  }

  @Post(':id/proposed/:proposedId/reject')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Dismiss a proposed test (member+)' })
  @ApiResponse({ status: 404, description: 'PR_PROPOSAL_NOT_FOUND' })
  reject(
    @Param('projectId') projectId: string,
    @Param('id', prId) id: string,
    @Param('proposedId', proposalId) proposed: string,
  ) {
    return this.proposals.reject(projectId, id, proposed);
  }

  @Post(':id/run')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Run the affected tests that have a script, on the PR branch (member+)',
  })
  @ApiResponse({ status: 409, description: 'PR_NOT_ANALYZED · PR_NO_SCRIPTS' })
  run(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('id', prId) id: string,
  ) {
    return this.actions.run(projectId, id, m.userId);
  }

  @Post(':id/status')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Mark the analyzed commit on GitHub with a commit status (member+)',
  })
  @ApiResponse({ status: 409, description: 'PR_NOT_ANALYZED' })
  @ApiResponse({ status: 502, description: 'PR_GITHUB_FAILED' })
  status(@Param('projectId') projectId: string, @Param('id', prId) id: string) {
    return this.actions.status(projectId, id);
  }

  @Post(':id/comment')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Write the analysis on the pull request; posting again edits it (member+)',
  })
  @ApiResponse({ status: 409, description: 'PR_NOT_ANALYZED' })
  comment(
    @Param('projectId') projectId: string,
    @Param('id', prId) id: string,
  ) {
    return this.actions.comment(projectId, id);
  }

  @Post(':id/change-set')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Group this pull request with another one, of another repository (member+)',
  })
  @ApiResponse({ status: 400, description: 'CHANGE_SET_SELF' })
  async joinChangeSet(
    @Param('projectId') projectId: string,
    @Param('id', prId) id: string,
    @Body() dto: JoinChangeSetDto,
  ) {
    await this.changeSets.join(projectId, id, dto.pullRequestId);
    return this.prs.get(projectId, id);
  }

  @Delete(':id/change-set')
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Take this pull request out of its change set; it is not grouped again by itself (member+)',
  })
  async leaveChangeSet(
    @Param('projectId') projectId: string,
    @Param('id', prId) id: string,
  ) {
    await this.changeSets.leave(projectId, id);
    return this.prs.get(projectId, id);
  }
}
