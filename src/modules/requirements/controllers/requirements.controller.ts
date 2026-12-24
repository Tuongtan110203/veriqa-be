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
  Put,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ProjectAccessGuard } from '../../projects/guards/project-access.guard';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import {
  ApplyNotionSyncDto,
  ImportNotionDto,
  PreviewNotionSyncDto,
  SyncNotionDto,
} from '../dto/notion.dto';
import {
  AddCriteriaDto,
  GenerateTestsDto,
  LinkTestCaseDto,
  UpdateRequirementDto,
  UploadRequirementDto,
} from '../dto/requirements.dto';
import {
  RequirementsService,
  type UploadedFile as Upload,
} from '../services/requirements.service';
import { TestGenerationService } from '../services/test-generation.service';
import { RequireFeature } from '../../workspaces/plan-features';

/** Each AI call costs money: at most 10 per minute per IP on these routes. */
const AiThrottle = () => Throttle({ default: { limit: 10, ttl: 60_000 } });
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

@ApiTags('requirements')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/requirements')
export class RequirementsController {
  constructor(
    private readonly requirements: RequirementsService,
    private readonly generation: TestGenerationService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Requirements of the project with coverage counts (any member)',
  })
  list(@Param('projectId') projectId: string) {
    return this.requirements.list(projectId);
  }

  @Post()
  @RequireRole('member')
  @AiThrottle()
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'PDF, DOCX, TXT or MD — max 20 MB',
        },
        title: { type: 'string' },
        autoAnalyze: { type: 'boolean', default: true },
      },
    },
  })
  @ApiOperation({
    summary:
      'Upload a requirement document (member+). Text is extracted; AI analysis starts unless autoAnalyze=false.',
  })
  @ApiResponse({
    status: 400,
    description: 'FILE_REQUIRED · UNSUPPORTED_FILE · VALIDATION_FAILED',
  })
  @ApiResponse({
    status: 413,
    description: 'DOCUMENT_TOO_LONG · PAYLOAD_TOO_LARGE (file over 20 MB)',
  })
  @ApiResponse({ status: 422, description: 'UNREADABLE_FILE · EMPTY_DOCUMENT' })
  upload(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @UploadedFile() file: Upload | undefined,
    @Body() dto: UploadRequirementDto,
  ) {
    return this.requirements.upload(m, projectId, file, dto);
  }

  @Post('import-notion')
  @RequireFeature('integrations')
  @RequireRole('member')
  @AiThrottle()
  @ApiOperation({
    summary:
      'Import 1–15 Notion pages into project requirements (member+). Starts AI analysis unless autoAnalyze=false.',
  })
  @ApiResponse({
    status: 404,
    description: 'NOTION_NOT_CONNECTED · NOTION_PAGE_NOT_FOUND',
  })
  @ApiResponse({ status: 409, description: 'NOTION_PAGE_ALREADY_IMPORTED' })
  @ApiResponse({ status: 422, description: 'NOTION_EMPTY_PAGE' })
  importNotion(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: ImportNotionDto,
  ) {
    return this.requirements.importFromNotion(m, projectId, dto);
  }

  @Post(':requirementId/sync-notion')
  @RequireFeature('integrations')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Re-sync a Notion-sourced requirement with latest Notion content (member+)',
  })
  @ApiResponse({
    status: 400,
    description: 'REQUIREMENT_NOT_FROM_NOTION',
  })
  @ApiResponse({
    status: 404,
    description:
      'REQUIREMENT_NOT_FOUND · NOTION_NOT_CONNECTED · NOTION_PAGE_NOT_FOUND',
  })
  syncNotion(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('requirementId', ParseUUIDPipe) id: string,
    @Body() dto: SyncNotionDto,
  ) {
    return this.requirements.syncFromNotion(m, projectId, id, dto);
  }

  @Post(':requirementId/sync-notion/preview')
  @RequireFeature('integrations')
  @RequireRole('member')
  @AiThrottle()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Fetch latest Notion content, compute line diff against current version, and propose incremental ACs (member+)',
  })
  previewSyncNotion(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('requirementId', ParseUUIDPipe) id: string,
    @Body() dto: PreviewNotionSyncDto,
  ) {
    return this.requirements.previewSyncFromNotion(m, projectId, id, dto);
  }

  @Post(':requirementId/sync-notion/apply')
  @RequireFeature('integrations')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Apply reviewed Notion sync changes and append user-approved acceptance criteria (member+)',
  })
  applySyncNotion(
    @Param('projectId') projectId: string,
    @Param('requirementId', ParseUUIDPipe) id: string,
    @Body() dto: ApplyNotionSyncDto,
  ) {
    return this.requirements.applySyncFromNotion(projectId, id, dto);
  }

  @Post(':requirementId/criteria')
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Append 1–10 acceptance criteria to a requirement, e.g. promoting detected risks to ACs (member+)',
  })
  addCriteria(
    @Param('projectId') projectId: string,
    @Param('requirementId', ParseUUIDPipe) id: string,
    @Body() dto: AddCriteriaDto,
  ) {
    return this.requirements.addCriteria(projectId, id, dto);
  }

  @Get(':requirementId')
  @ApiOperation({
    summary:
      'Requirement with acceptance criteria (covered or not) and linked test cases',
  })
  @ApiResponse({ status: 404, description: 'REQUIREMENT_NOT_FOUND' })
  get(
    @Param('projectId') projectId: string,
    @Param('requirementId', ParseUUIDPipe) id: string,
  ) {
    return this.requirements.get(projectId, id);
  }

  @Patch(':requirementId')
  @RequireRole('member')
  @ApiOperation({ summary: 'Rename / set module (member+)' })
  update(
    @Param('projectId') projectId: string,
    @Param('requirementId', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRequirementDto,
  ) {
    return this.requirements.update(projectId, id, dto);
  }

  @Delete(':requirementId')
  @RequireRole('member')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Delete a requirement (member+). Its test cases are kept; only the links go.',
  })
  async remove(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('requirementId', ParseUUIDPipe) id: string,
  ) {
    await this.requirements.remove(m, projectId, id);
  }

  @Post(':requirementId/analyze')
  @RequireRole('member')
  @AiThrottle()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary:
      '(Re-)run AI analysis in the background (member+). Poll the requirement for its status.',
  })
  @ApiResponse({
    status: 409,
    description: 'ANALYSIS_RUNNING · AI_NOT_CONFIGURED · AI_BUDGET_EXCEEDED',
  })
  analyze(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('requirementId', ParseUUIDPipe) id: string,
  ) {
    return this.requirements.analyze(m, projectId, id);
  }

  @Put(':requirementId/test-cases/:caseId')
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Link a test case to the requirement and to the criteria it covers (member+)',
  })
  @ApiResponse({ status: 400, description: 'CRITERION_NOT_FOUND' })
  @ApiResponse({
    status: 404,
    description: 'REQUIREMENT_NOT_FOUND · TEST_CASE_NOT_FOUND',
  })
  link(
    @Param('projectId') projectId: string,
    @Param('requirementId', ParseUUIDPipe) id: string,
    @Param('caseId', ParseUUIDPipe) caseId: string,
    @Body() dto: LinkTestCaseDto,
  ) {
    return this.requirements.link(projectId, id, caseId, dto);
  }

  @Delete(':requirementId/test-cases/:caseId')
  @RequireRole('member')
  @ApiOperation({ summary: 'Unlink a test case (member+)' })
  unlink(
    @Param('projectId') projectId: string,
    @Param('requirementId', ParseUUIDPipe) id: string,
    @Param('caseId', ParseUUIDPipe) caseId: string,
  ) {
    return this.requirements.unlink(projectId, id, caseId);
  }

  @Post(':requirementId/generations')
  @RequireRole('member')
  @AiThrottle()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary:
      'Generate scenarios + test cases with AI in the background (member+). Poll the generation.',
  })
  @ApiResponse({
    status: 409,
    description:
      'REQUIREMENT_NOT_ANALYZED · AI_NOT_CONFIGURED · AI_BUDGET_EXCEEDED',
  })
  generate(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('requirementId', ParseUUIDPipe) id: string,
    @Body() dto: GenerateTestsDto,
  ) {
    return this.generation.generate(m, projectId, id, dto);
  }

  @Get(':requirementId/generations')
  @ApiOperation({
    summary: 'Latest 20 generations of the requirement (without their cases)',
  })
  generations(
    @Param('projectId') projectId: string,
    @Param('requirementId', ParseUUIDPipe) id: string,
  ) {
    return this.generation.list(projectId, id);
  }
}
