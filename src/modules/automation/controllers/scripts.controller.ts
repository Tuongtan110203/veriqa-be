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
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import { AutomationErrors } from '../automation.errors';
import { GenerateScriptDto, UpdateScriptDto } from '../dto/scripts.dto';
import { ScriptGenerationService } from '../services/script-generation.service';
import { ScriptPrService } from '../services/script-pr.service';
import { ScriptsService } from '../services/scripts.service';
import { RequireFeature } from '../../workspaces/plan-features';

const scriptId = new ParseUUIDPipe({
  exceptionFactory: () => AutomationErrors.scriptNotFound(),
});
const jobId = new ParseUUIDPipe({
  exceptionFactory: () => AutomationErrors.jobNotFound(),
});

@ApiTags('automation')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@UseGuards(ProjectAccessGuard)
@RequireFeature('automation')
@Controller('projects/:projectId/scripts')
export class ScriptsController {
  constructor(
    private readonly scripts: ScriptsService,
    private readonly generation: ScriptGenerationService,
    private readonly pulls: ScriptPrService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Scripts of the project, by path (any member)' })
  list(@Param('projectId') projectId: string) {
    return this.scripts.list(projectId);
  }

  @Post('generate')
  @RequireRole('member')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Write a Playwright spec for test cases with AI (member+)',
  })
  @ApiResponse({ status: 404, description: 'SCRIPT_CASE_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'SCRIPT_PATH_TAKEN' })
  generate(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: GenerateScriptDto,
  ) {
    return this.generation.start(m, projectId, dto);
  }

  // before ':scriptId', or 'repo' would be read as an id
  @Get('repo')
  @RequireRole('member')
  @ApiOperation({
    summary: 'What the AI can follow in the connected repository (member+)',
  })
  @ApiResponse({ status: 502, description: 'SCRIPT_GITHUB_FAILED' })
  repository(@Param('projectId') projectId: string) {
    return this.generation.repository(projectId);
  }

  @Get('jobs/:jobId')
  @ApiOperation({ summary: 'Progress of a generation (any member)' })
  @ApiResponse({ status: 404, description: 'SCRIPT_JOB_NOT_FOUND' })
  job(
    @Param('projectId') projectId: string,
    @Param('jobId', jobId) id: string,
  ) {
    return this.generation.job(projectId, id);
  }

  @Get(':scriptId')
  @ApiOperation({ summary: 'One script with its code (any member)' })
  @ApiResponse({ status: 404, description: 'SCRIPT_NOT_FOUND' })
  get(
    @Param('projectId') projectId: string,
    @Param('scriptId', scriptId) id: string,
  ) {
    return this.scripts.get(projectId, id);
  }

  @Patch(':scriptId')
  @RequireRole('member')
  @ApiOperation({
    summary: 'Edit code or path; it needs approval again (member+)',
  })
  @ApiResponse({ status: 409, description: 'SCRIPT_PATH_TAKEN' })
  update(
    @Param('projectId') projectId: string,
    @Param('scriptId', scriptId) id: string,
    @Body() dto: UpdateScriptDto,
  ) {
    return this.scripts.update(projectId, id, dto);
  }

  @Post(':scriptId/approve')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark the script as reviewed (member+)' })
  approve(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('scriptId', scriptId) id: string,
  ) {
    return this.scripts.approve(m, projectId, id);
  }

  @Post(':scriptId/pull-request')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Open or update the GitHub pull request of the script (member+)',
  })
  @ApiResponse({
    status: 409,
    description: 'SCRIPT_NOT_APPROVED · SCRIPT_REPO_NOT_CONNECTED',
  })
  @ApiResponse({ status: 502, description: 'SCRIPT_GITHUB_FAILED' })
  pullRequest(
    @Param('projectId') projectId: string,
    @Param('scriptId', scriptId) id: string,
  ) {
    return this.pulls.open(projectId, id);
  }

  @Post(':scriptId/sync')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Check on GitHub whether the pull request was merged (member+)',
  })
  sync(
    @Param('projectId') projectId: string,
    @Param('scriptId', scriptId) id: string,
  ) {
    return this.pulls.sync(projectId, id);
  }

  @Post(':scriptId/run')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Run this spec on the repository CI (member+)',
  })
  @ApiResponse({
    status: 409,
    description:
      'SCRIPT_REPO_NOT_CONNECTED · SCRIPT_NOT_IN_REPO · SCRIPT_WORKFLOW_NO_SPEC_INPUT',
  })
  run(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('scriptId', scriptId) id: string,
  ) {
    return this.pulls.run(projectId, id, m.userId);
  }

  @Delete(':scriptId')
  @RequireRole('member')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete the script in Veriqa (member+)' })
  remove(
    @Param('projectId') projectId: string,
    @Param('scriptId', scriptId) id: string,
  ) {
    return this.scripts.delete(projectId, id);
  }
}
