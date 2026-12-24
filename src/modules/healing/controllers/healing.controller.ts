import {
  Body,
  Controller,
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
import {
  ApproveHealDto,
  UpdateHealingPolicyDto,
  VerifyHealDto,
} from '../dto/healing.dto';
import { HealErrors } from '../healing.errors';
import type { HealStatus } from '../repositories/healing.repository';
import { HealingService } from '../services/healing.service';
import { RequireFeature } from '../../workspaces/plan-features';

const healId = new ParseUUIDPipe({
  exceptionFactory: () => HealErrors.notFound(),
});
const STATUSES = ['pending_review', 'auto_applied', 'approved', 'rejected'];

@ApiTags('self-healing')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@UseGuards(ProjectAccessGuard)
@RequireFeature('selfHealing')
@Controller('projects/:projectId/healing')
export class HealingController {
  constructor(private readonly healing: HealingService) {}

  @Get('policy')
  @ApiOperation({
    summary: 'How the project handles broken locators (any member)',
  })
  policy(@Param('projectId') projectId: string) {
    return this.healing.policy(projectId);
  }

  @Patch('policy')
  @RequireRole('admin')
  @ApiOperation({ summary: 'Change the healing policy (admin+)' })
  setPolicy(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: UpdateHealingPolicyDto,
  ) {
    return this.healing.setPolicy(projectId, m.userId, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'Locator suggestions, newest first, with counts (any member)',
  })
  @ApiQuery({ name: 'status', enum: STATUSES, required: false })
  list(
    @Param('projectId') projectId: string,
    @Query('status') status?: string,
  ) {
    const only = STATUSES.includes(status ?? '')
      ? [status as HealStatus]
      : undefined;
    return this.healing.list(projectId, only);
  }

  @Post('scan')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Look at recent failed CI tests for broken locators and suggest fixes (member+)',
  })
  @ApiResponse({ status: 409, description: 'HEAL_OFF' })
  scan(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
  ) {
    return this.healing.scan(m, projectId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One suggestion with its candidates (any member)' })
  @ApiResponse({ status: 404, description: 'HEAL_NOT_FOUND' })
  get(@Param('projectId') projectId: string, @Param('id', healId) id: string) {
    return this.healing.get(projectId, id);
  }

  @Post(':id/analyze')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ask the AI again for this suggestion (member+)' })
  @ApiResponse({ status: 409, description: 'HEAL_NOT_PENDING' })
  @ApiResponse({ status: 502, description: 'HEAL_AI_FAILED' })
  analyze(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('id', healId) id: string,
  ) {
    return this.healing.analyze(m, projectId, id);
  }

  @Post(':id/approve')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Accept a locator and open the pull request that applies it (member+)',
  })
  @ApiResponse({ status: 404, description: 'HEAL_CANDIDATE_NOT_FOUND' })
  @ApiResponse({
    status: 409,
    description:
      'HEAL_NOT_PENDING · HEAL_NO_CANDIDATES · HEAL_REPO_NOT_CONNECTED · HEAL_FILE_NOT_FOUND · HEAL_LOCATOR_NOT_IN_FILE',
  })
  @ApiResponse({ status: 422, description: 'HEAL_UNSAFE_LOCATOR' })
  @ApiResponse({ status: 502, description: 'HEAL_GITHUB_FAILED' })
  approve(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('id', healId) id: string,
    @Body() dto: ApproveHealDto,
  ) {
    return this.healing.approve(projectId, id, m.userId, dto.candidateId);
  }

  @Post(':id/reject')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Dismiss the suggestion (member+)' })
  @ApiResponse({ status: 409, description: 'HEAL_NOT_PENDING' })
  reject(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('id', healId) id: string,
  ) {
    return this.healing.reject(projectId, id, m.userId);
  }

  @Post(':id/verify')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Run the fixed test on the pull request branch through CI (member+)',
  })
  @ApiResponse({ status: 409, description: 'HEAL_NOT_APPLIED' })
  verify(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('id', healId) id: string,
    @Body() dto: VerifyHealDto,
  ) {
    return this.healing.verify(projectId, id, m.userId, dto.browser);
  }
}
