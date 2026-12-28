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
import {
  BulkUpdateDto,
  CaseIdsDto,
  CreateTagDto,
  CreateTestCaseDto,
  ExportTestCasesDto,
  ImportTestCasesDto,
  ListTestCasesQuery,
  UpdateTagDto,
  UpdateTestCaseDto,
} from '../dto/test-cases.dto';
import { TestCasesService } from '../services/test-cases.service';
import { TestManagementErrors } from '../test-management.errors';

/** A case id that isn't a UUID can't exist → same 404 as an unknown one. */
const caseIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => TestManagementErrors.caseNotFound(),
});

const tagIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => TestManagementErrors.tagNotFound(),
});

@ApiTags('test-cases')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@ApiResponse({
  status: 404,
  description: 'PROJECT_NOT_FOUND (also when not a member)',
})
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId')
export class TestCasesController {
  constructor(private readonly cases: TestCasesService) {}

  @Get('test-cases')
  @ApiOperation({
    summary:
      'Search / filter / sort test cases, paginated (meta: page, pageSize, total). suiteId includes sub-suites.',
  })
  @ApiResponse({ status: 404, description: 'SUITE_NOT_FOUND (suiteId filter)' })
  list(
    @Param('projectId') projectId: string,
    @Query() query: ListTestCasesQuery,
  ) {
    return this.cases.list(projectId, query);
  }

  // Declared before 'test-cases/:caseId' so "per-suite" isn't taken for a case id.
  @Get('test-cases/per-suite')
  @ApiOperation({
    summary:
      'How many test cases match the same filters as the list, in each suite itself (sub-suites apart)',
  })
  @ApiResponse({ status: 404, description: 'SUITE_NOT_FOUND (suiteId filter)' })
  countPerSuite(
    @Param('projectId') projectId: string,
    @Query() query: ListTestCasesQuery,
  ) {
    return this.cases.countPerSuite(projectId, query);
  }

  @Post('test-cases')
  @RequireRole('member')
  @ApiOperation({ summary: 'Create a test case (member+); numbered <KEY>-<n>' })
  @ApiResponse({ status: 400, description: 'OWNER_NOT_MEMBER' })
  @ApiResponse({ status: 404, description: 'SUITE_NOT_FOUND' })
  create(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: CreateTestCaseDto,
  ) {
    return this.cases.create(m, projectId, dto);
  }

  @Post('test-cases/import')
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Create many cases from parsed CSV/Excel rows in one transaction (member+, ≤ 1000)',
  })
  @ApiResponse({ status: 400, description: 'OWNER_NOT_MEMBER' })
  @ApiResponse({ status: 404, description: 'SUITE_NOT_FOUND' })
  import(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: ImportTestCasesDto,
  ) {
    return this.cases.import(m, projectId, dto);
  }

  @Post('test-cases/export')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Export test cases (xlsx, csv, or md) with preconditions, steps, and expected results',
  })
  async exportCases(
    @Param('projectId') projectId: string,
    @Body() dto: ExportTestCasesDto,
  ) {
    const f = await this.cases.exportCases(projectId, dto);
    return new StreamableFile(f.buffer, {
      type: f.contentType,
      disposition: `attachment; filename="${f.fileName}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
      length: f.buffer.length,
    });
  }

  @Post('test-cases/bulk')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Apply one patch (status, priority, suite, tags…) to many cases (member+). Unknown ids are skipped.',
  })
  @ApiResponse({ status: 400, description: 'OWNER_NOT_MEMBER' })
  @ApiResponse({ status: 404, description: 'SUITE_NOT_FOUND' })
  bulkUpdate(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: BulkUpdateDto,
  ) {
    return this.cases.bulkUpdate(m, projectId, dto.ids, dto.patch);
  }

  @Post('test-cases/bulk-delete')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiOperation({
    summary: 'Delete many cases (member+, restorable one by one)',
  })
  bulkDelete(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: CaseIdsDto,
  ) {
    return this.cases.delete(m, projectId, dto.ids);
  }

  @Post('test-cases/delete-unsuited')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Delete all live cases in "No suite" (member+, restorable one by one)',
  })
  deleteUnsuited(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
  ) {
    return this.cases.deleteUnsuited(m, projectId);
  }

  // Declared before 'test-cases/:caseId' so "archive" isn't taken for a case id.
  @Get('test-cases/archive')
  @ApiOperation({
    summary:
      'List soft-deleted (archived) test cases, paginated, newest deletion first (any member)',
  })
  listArchived(
    @Param('projectId') projectId: string,
    @Query() query: ListTestCasesQuery,
  ) {
    return this.cases.listArchived(projectId, query);
  }

  @Post('test-cases/bulk-restore')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiOperation({
    summary: 'Restore many archived (soft-deleted) test cases (member+)',
  })
  bulkRestore(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: CaseIdsDto,
  ) {
    return this.cases.bulkRestore(m, projectId, dto.ids);
  }

  @Delete('test-cases/archive')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Permanently delete all archived (soft-deleted) test cases in the project (member+)',
  })
  emptyArchive(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
  ) {
    return this.cases.emptyArchive(m, projectId);
  }

  // Declared before 'test-cases/:caseId' so "stats" isn't taken for a case id.
  @Get('test-cases/stats')
  @ApiOperation({
    summary:
      'Counts of live cases: total, automated, byResult, byStatus (any member)',
  })
  stats(@Param('projectId') projectId: string) {
    return this.cases.stats(projectId);
  }

  @Get('test-cases/:caseId')
  @ApiOperation({ summary: 'One test case with steps (any member)' })
  @ApiResponse({ status: 404, description: 'TEST_CASE_NOT_FOUND' })
  get(
    @Param('projectId') projectId: string,
    @Param('caseId', caseIdPipe) caseId: string,
  ) {
    return this.cases.get(projectId, caseId);
  }

  @Patch('test-cases/:caseId')
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Edit a test case (member+). `steps` / `tags` replace the whole list when sent. Adds a history version.',
  })
  @ApiResponse({ status: 400, description: 'OWNER_NOT_MEMBER' })
  @ApiResponse({
    status: 404,
    description: 'TEST_CASE_NOT_FOUND · SUITE_NOT_FOUND',
  })
  update(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('caseId', caseIdPipe) caseId: string,
    @Body() dto: UpdateTestCaseDto,
  ) {
    return this.cases.update(m, projectId, caseId, dto);
  }

  @Delete('test-cases/:caseId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequireRole('member')
  @ApiOperation({ summary: 'Delete a test case (member+; restorable)' })
  @ApiResponse({ status: 404, description: 'TEST_CASE_NOT_FOUND' })
  async remove(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('caseId', caseIdPipe) caseId: string,
  ) {
    await this.cases.deleteOne(m, projectId, caseId);
  }

  @Delete('test-cases/:caseId/permanent')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Permanently delete a single archived (soft-deleted) test case (member+)',
  })
  @ApiResponse({ status: 404, description: 'TEST_CASE_NOT_FOUND' })
  permanentDelete(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('caseId', caseIdPipe) caseId: string,
  ) {
    return this.cases.permanentDelete(m, projectId, caseId);
  }

  @Post('test-cases/:caseId/restore')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiOperation({ summary: 'Undo a delete (member+)' })
  @ApiResponse({ status: 404, description: 'TEST_CASE_NOT_FOUND' })
  restore(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('caseId', caseIdPipe) caseId: string,
  ) {
    return this.cases.restore(m, projectId, caseId);
  }

  @Get('test-cases/:caseId/revisions')
  @ApiOperation({
    summary:
      'Edit history, newest first: version, changed fields, who, when, snapshot (any member)',
  })
  @ApiResponse({ status: 404, description: 'TEST_CASE_NOT_FOUND' })
  history(
    @Param('projectId') projectId: string,
    @Param('caseId', caseIdPipe) caseId: string,
  ) {
    return this.cases.history(projectId, caseId);
  }

  @Post('test-cases/:caseId/revisions/:version/restore')
  @RequireRole('member')
  @ApiOperation({
    summary: 'Restore a test case to a previous revision (member+)',
  })
  restoreRevision(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('caseId', caseIdPipe) caseId: string,
    @Param('version') version: string,
  ) {
    return this.cases.restoreRevision(m, projectId, caseId, Number(version));
  }

  @Get('tags')
  @ApiOperation({
    summary: 'Tags of the project with how many cases use each (any member)',
  })
  tags(@Param('projectId') projectId: string) {
    return this.cases.tagList(projectId);
  }

  @Post('tags')
  @RequireRole('member')
  @ApiOperation({ summary: 'Create a project tag (member+)' })
  createTag(@Param('projectId') projectId: string, @Body() dto: CreateTagDto) {
    return this.cases.createTag(projectId, dto);
  }

  @Patch('tags/:tagId')
  @RequireRole('member')
  @ApiOperation({
    summary: 'Update or enable/disable a project tag (member+)',
  })
  updateTag(
    @Param('projectId') projectId: string,
    @Param('tagId', tagIdPipe) tagId: string,
    @Body() dto: UpdateTagDto,
  ) {
    return this.cases.updateTag(projectId, tagId, dto);
  }

  @Delete('tags/:tagId')
  @RequireRole('member')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a project tag (member+)' })
  async deleteTag(
    @Param('projectId') projectId: string,
    @Param('tagId', tagIdPipe) tagId: string,
  ) {
    await this.cases.deleteTag(projectId, tagId);
  }
}
