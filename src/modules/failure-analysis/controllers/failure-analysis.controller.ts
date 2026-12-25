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
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { WithMeta } from '../../../common/http/api-response';
import { ProjectAccessGuard } from '../../projects/guards/project-access.guard';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import {
  AnalyzeRunDto,
  ListFailuresQuery,
  UpdateFailureSettingsDto,
  ListFlakyTestsQuery,
  QuarantineCaseDto,
  UpdateFlakyTestDto,
  UpdateFailureClusterDto,
} from '../dto/failure-analysis.dto';
import { FailureAnalysisErrors } from '../failure-analysis.errors';
import { FailureAnalysisService } from '../services/failure-analysis.service';
import { FlakyAnalysisService } from '../services/flaky-analysis.service';
import { FlakyService } from '../services/flaky.service';

const clusterIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => FailureAnalysisErrors.clusterNotFound(),
});

const runIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => FailureAnalysisErrors.runNotFound(),
});

const caseIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => FailureAnalysisErrors.caseNotFound(),
});

@ApiTags('failure-analysis')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@ApiResponse({
  status: 404,
  description: 'PROJECT_NOT_FOUND (also when not a member)',
})
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId')
export class FailureAnalysisController {
  constructor(
    private readonly analysis: FailureAnalysisService,
    private readonly flaky: FlakyService,
    private readonly flakyAnalysis: FlakyAnalysisService,
  ) {}

  @Get('failures')
  @RequireRole('viewer')
  @ApiOperation({ summary: 'List failure clusters (viewer+)' })
  async listFailures(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Query() query: ListFailuresQuery,
  ) {
    const { items, total } = await this.analysis.list(m, projectId, query);
    return new WithMeta(items, {
      page: query.page,
      pageSize: query.pageSize,
      total,
    });
  }

  // before failures/:clusterId, which would read "settings" as an id
  @Get('failures/settings')
  @RequireRole('viewer')
  @ApiOperation({
    summary:
      'Automatic analysis of CI failures: grouping is always on; autoAnalyzeWithAi also asks the AI (viewer+)',
  })
  failureSettings(@Param('projectId') projectId: string) {
    return this.analysis.settings(projectId);
  }

  @Patch('failures/settings')
  @RequireRole('admin')
  @ApiOperation({
    summary:
      'Switch the automatic AI analysis of CI failures on or off, and how many groups per run (admin+; it spends AI turns in the name of who switches it on)',
  })
  updateFailureSettings(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: UpdateFailureSettingsDto,
  ) {
    return this.analysis.setSettings(m, projectId, dto);
  }

  // before failures/:clusterId, which would read "facets" as an id
  @Get('failures/facets')
  @RequireRole('viewer')
  @ApiOperation({
    summary:
      'Counts for the failure list filters: per status, per class, and the runs that have clusters (viewer+)',
  })
  facets(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Query() query: ListFailuresQuery,
  ) {
    return this.analysis.facets(m, projectId, query);
  }

  @Get('failures/:clusterId')
  @RequireRole('viewer')
  @ApiParam({ name: 'clusterId', format: 'uuid' })
  @ApiOperation({ summary: 'Get failure cluster detail (viewer+)' })
  @ApiResponse({ status: 404, description: 'CLUSTER_NOT_FOUND' })
  getFailure(
    @Param('projectId') projectId: string,
    @Param('clusterId', clusterIdPipe) clusterId: string,
  ) {
    return this.analysis.get(projectId, clusterId);
  }

  @Post('runs/:runId/analyze-failures')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiParam({ name: 'runId', format: 'uuid' })
  @ApiOperation({
    summary: 'Cluster failed results of a run and run AI analysis (member+)',
  })
  @ApiResponse({ status: 404, description: 'RUN_NOT_FOUND' })
  analyzeRun(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Body() dto: AnalyzeRunDto,
  ) {
    return this.analysis.analyzeRun(
      m,
      projectId,
      runId,
      dto.reanalyze ?? false,
    );
  }

  @Post('failures/:clusterId/analyze')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiParam({ name: 'clusterId', format: 'uuid' })
  @ApiOperation({ summary: 'Re-analyze a failure cluster with AI (member+)' })
  @ApiResponse({ status: 404, description: 'CLUSTER_NOT_FOUND' })
  analyzeCluster(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('clusterId', clusterIdPipe) clusterId: string,
  ) {
    return this.analysis.analyzeCluster(m, projectId, clusterId);
  }

  @Patch('failures/:clusterId')
  @RequireRole('member')
  @ApiParam({ name: 'clusterId', format: 'uuid' })
  @ApiOperation({
    summary:
      'Update failure cluster status, classification, or assignee (member+)',
  })
  @ApiResponse({
    status: 404,
    description: 'CLUSTER_NOT_FOUND | ASSIGNEE_NOT_FOUND',
  })
  updateFailure(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('clusterId', clusterIdPipe) clusterId: string,
    @Body() dto: UpdateFailureClusterDto,
  ) {
    return this.analysis.update(m, projectId, clusterId, dto);
  }

  @Get('flaky-tests')
  @RequireRole('viewer')
  @ApiOperation({ summary: 'List flaky and quarantined test cases (viewer+)' })
  async listFlaky(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Query() query: ListFlakyTestsQuery,
  ) {
    const { items, total, counts } = await this.flaky.list(projectId, {
      ...query,
      userId: m.userId,
    });
    return new WithMeta(items, {
      page: query.page,
      pageSize: query.pageSize,
      total,
      counts,
    });
  }

  @Get('flaky-tests/:caseId')
  @ApiParam({ name: 'caseId', format: 'uuid' })
  @ApiOperation({
    summary:
      'One test: its last results, its bugs and why the AI thinks it is flaky (any member)',
  })
  @ApiResponse({ status: 404, description: 'TEST_CASE_NOT_FOUND' })
  getFlaky(
    @Param('projectId') projectId: string,
    @Param('caseId', caseIdPipe) caseId: string,
  ) {
    return this.flaky.get(projectId, caseId);
  }

  @Patch('flaky-tests/:caseId')
  @RequireRole('member')
  @ApiParam({ name: 'caseId', format: 'uuid' })
  @ApiOperation({ summary: 'Assign a flaky test to a teammate (member+)' })
  @ApiResponse({
    status: 404,
    description: 'TEST_CASE_NOT_FOUND · ASSIGNEE_NOT_FOUND',
  })
  assignFlaky(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('caseId', caseIdPipe) caseId: string,
    @Body() dto: UpdateFlakyTestDto,
  ) {
    return this.flaky.assign(m, projectId, caseId, dto.assigneeId);
  }

  @Post('flaky-tests/:caseId/analyze')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiParam({ name: 'caseId', format: 'uuid' })
  @ApiOperation({
    summary: 'Ask the AI why the test is flaky; one AI turn (member+)',
  })
  @ApiResponse({ status: 404, description: 'TEST_CASE_NOT_FOUND' })
  @ApiResponse({
    status: 409,
    description: 'FLAKY_NO_HISTORY · AI_NOT_CONFIGURED · AI_BUDGET_EXCEEDED',
  })
  analyzeFlaky(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('caseId', caseIdPipe) caseId: string,
  ) {
    return this.flakyAnalysis.analyze(m, projectId, caseId);
  }

  @Post('flaky-tests/recompute')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiOperation({
    summary: 'Recompute flaky scores from execution history (member+)',
  })
  recomputeFlaky(@Param('projectId') projectId: string) {
    return this.flaky.recompute(projectId);
  }

  @Post('test-cases/:caseId/quarantine')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiParam({ name: 'caseId', format: 'uuid' })
  @ApiOperation({ summary: 'Quarantine or unquarantine a test case (member+)' })
  @ApiResponse({ status: 404, description: 'TEST_CASE_NOT_FOUND' })
  quarantineCase(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('caseId', caseIdPipe) caseId: string,
    @Body() dto: QuarantineCaseDto,
  ) {
    return this.flaky.quarantine(m, projectId, caseId, dto.quarantined);
  }
}
