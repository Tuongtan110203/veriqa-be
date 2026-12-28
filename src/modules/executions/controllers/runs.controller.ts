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
  StreamableFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AnyFilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../../common/auth.decorators';
import { ProjectAccessGuard } from '../../projects/guards/project-access.guard';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import {
  CreateRunDto,
  ListRunsQuery,
  ReportQuery,
  RerunDto,
  UpdateRunDto,
} from '../dto/runs.dto';
import { JunitRunDto } from '../dto/junit.dto';
import { ExecutionErrors } from '../executions.errors';
import { JUNIT_FORM, junitUpload } from '../junit-upload';
import type { UploadedFile as Upload } from '../services/evidence.service';
import { JunitImportService } from '../services/junit-import.service';
import { ReportService } from '../services/report.service';
import { ResultsService } from '../services/results.service';
import { RunsService } from '../services/runs.service';

/** A run id that isn't a UUID can't exist → same 404 as an unknown one. */
export const runIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => ExecutionErrors.runNotFound(),
});

@ApiTags('runs')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@ApiResponse({
  status: 404,
  description: 'PROJECT_NOT_FOUND (also when not a member)',
})
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId')
export class RunsController {
  constructor(
    private readonly runs: RunsService,
    private readonly results: ResultsService,
    private readonly reports: ReportService,
    private readonly junit: JunitImportService,
  ) {}

  @Get('runs')
  @ApiOperation({
    summary:
      'Test runs (manual and automated), newest first, paginated (meta: page, pageSize, total)',
  })
  list(@Param('projectId') projectId: string, @Query() q: ListRunsQuery) {
    return this.runs.list(projectId, q);
  }

  @Post('runs')
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Start a manual run (member+): the picked cases (caseIds / suiteIds / tags / all) are copied in as Untested',
  })
  @ApiResponse({
    status: 400,
    description: 'RUN_HAS_NO_CASES · RUN_TOO_MANY_CASES · ASSIGNEE_NOT_MEMBER',
  })
  create(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: CreateRunDto,
  ) {
    return this.runs.create(m, projectId, dto);
  }

  @Post('runs/import-junit')
  @RequireRole('member')
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: JUNIT_FORM })
  @UseInterceptors(AnyFilesInterceptor(junitUpload))
  @ApiOperation({
    summary:
      'Save JUnit XML reports (Cypress, Selenium, JUnit, Jest, pytest…) as one finished automated run (member+)',
  })
  @ApiResponse({
    status: 400,
    description:
      'FILE_REQUIRED · JUNIT_INVALID · JUNIT_EMPTY · JUNIT_TOO_MANY_TESTS',
  })
  @ApiResponse({ status: 413, description: 'JUNIT_TOO_LARGE' })
  importJunit(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @UploadedFiles() files: Upload[] | undefined,
    @Body() dto: JunitRunDto,
  ) {
    return this.junit.fromPerson(m, projectId, files, dto);
  }

  @Get('runs/:runId')
  @ApiOperation({ summary: 'One run with its totals (any member)' })
  @ApiResponse({ status: 404, description: 'RUN_NOT_FOUND' })
  get(
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
  ) {
    return this.runs.get(projectId, runId);
  }

  @Get('runs/:runId/report')
  @ApiOperation({
    summary:
      'Everything for a run report (summary, tests with steps, comments, file names) — the FE prints it to PDF (any member)',
  })
  @ApiResponse({ status: 404, description: 'RUN_NOT_FOUND' })
  report(
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
  ) {
    return this.reports.data(projectId, runId);
  }

  @Get('runs/:runId/report/xlsx')
  @ApiOperation({
    summary:
      'Run report as an Excel workbook: Summary, Results, Steps (any member). ?tz= sets the time zone of dates.',
  })
  @ApiResponse({ status: 404, description: 'RUN_NOT_FOUND' })
  async reportXlsx(
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Query() q: ReportQuery,
  ) {
    const f = await this.reports.xlsx(projectId, runId, q.tz ?? 'UTC');
    return new StreamableFile(f.buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="${f.fileName}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
      length: f.buffer.length,
    });
  }

  @Patch('runs/:runId')
  @RequireRole('member')
  @ApiOperation({ summary: 'Rename / describe a manual run (member+)' })
  @ApiResponse({ status: 404, description: 'RUN_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'RUN_NOT_MANUAL' })
  update(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Body() dto: UpdateRunDto,
  ) {
    return this.runs.update(m, projectId, runId, dto);
  }

  @Get('runs/:runId/activity')
  @RequireRole('viewer')
  @ApiOperation({
    summary:
      'Who did what on a run: status changes, reopen, assignments, step results — with old → new values',
  })
  @ApiResponse({ status: 404, description: 'RUN_NOT_FOUND' })
  activity(
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
  ) {
    return this.runs.activityOf(projectId, runId);
  }

  @Post('runs/:runId/complete')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Complete a manual run (member+): failed if any test failed or is blocked, else passed. Results become read-only.',
  })
  @ApiResponse({ status: 404, description: 'RUN_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'RUN_CLOSED · RUN_NOT_MANUAL' })
  complete(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
  ) {
    return this.runs.complete(m, projectId, runId);
  }

  @Post('runs/:runId/reopen')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiOperation({ summary: 'Reopen a completed manual run (member+)' })
  @ApiResponse({ status: 404, description: 'RUN_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'RUN_NOT_CLOSED · RUN_NOT_MANUAL' })
  reopen(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
  ) {
    return this.runs.reopen(m, projectId, runId);
  }

  @Post('runs/:runId/rerun')
  @RequireRole('member')
  @ApiOperation({
    summary:
      'New manual run with the tests that ended failed / blocked / retest (or the given statuses) (member+)',
  })
  @ApiResponse({ status: 400, description: 'NOTHING_TO_RERUN' })
  @ApiResponse({ status: 404, description: 'RUN_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'RUN_NOT_MANUAL' })
  rerun(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Body() dto: RerunDto,
  ) {
    return this.runs.rerun(m, projectId, runId, dto);
  }

  @Delete('runs/:runId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Delete a run with its results and files (its creator, or admin+). Not restorable.',
  })
  @ApiResponse({ status: 403, description: 'NOT_YOUR_RUN' })
  @ApiResponse({ status: 404, description: 'RUN_NOT_FOUND' })
  async remove(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
  ) {
    await this.runs.delete(m, projectId, runId);
  }

  @Post('runs/:runId/share')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Generate a read-only public share link for a test run (member+)',
  })
  share(
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
  ) {
    return this.runs.createShareLink(projectId, runId);
  }

  @Get('test-cases/:caseId/runs')
  @ApiOperation({
    summary:
      'Results of one test case across runs, newest first (≤ 50) — drawer "Runs" tab (any member)',
  })
  caseHistory(
    @Param('projectId') projectId: string,
    @Param('caseId', ParseUUIDPipe) caseId: string,
  ) {
    return this.results.caseHistory(projectId, caseId);
  }
}

@ApiTags('runs')
@Controller('public/runs')
export class PublicRunsController {
  constructor(private readonly runs: RunsService) {}

  @Public()
  @Get(':token')
  @ApiOperation({
    summary: 'Read-only shared test run report (public token)',
  })
  get(@Param('token') token: string) {
    return this.runs.getPublicReport(token);
  }
}
