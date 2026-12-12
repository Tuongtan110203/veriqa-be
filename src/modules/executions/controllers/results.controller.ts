import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  StreamableFile,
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
import { ProjectAccessGuard } from '../../projects/guards/project-access.guard';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import {
  BulkUpdateResultsDto,
  CommentDto,
  ListResultsQuery,
  UpdateResultDto,
  UpdateStepDto,
  UploadAttachmentDto,
} from '../dto/results.dto';
import { ExecutionErrors } from '../executions.errors';
import {
  EvidenceService,
  MAX_ATTACHMENT_BYTES,
  type UploadedFile as Upload,
} from '../services/evidence.service';
import { ResultsService } from '../services/results.service';
import { runIdPipe } from './runs.controller';

const resultIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => ExecutionErrors.resultNotFound(),
});
const stepIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => ExecutionErrors.stepNotFound(),
});
const attachmentIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => ExecutionErrors.attachmentNotFound(),
});
const commentIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => ExecutionErrors.commentNotFound(),
});

@ApiTags('runs')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@ApiParam({ name: 'runId', format: 'uuid' })
@ApiResponse({
  status: 404,
  description: 'PROJECT_NOT_FOUND (also when not a member) · RUN_NOT_FOUND',
})
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/runs/:runId/results')
export class ResultsController {
  constructor(
    private readonly results: ResultsService,
    private readonly evidence: EvidenceService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'Tests of the run in order, filtered by status / assignee ("me", "none", id) / text, paginated (meta: page, pageSize, total)',
  })
  list(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Query() q: ListResultsQuery,
  ) {
    return this.results.list(m, projectId, runId, q);
  }

  @Post('bulk')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Set status and/or assignee on many tests (member+). Ids outside the run are skipped.',
  })
  @ApiResponse({ status: 400, description: 'ASSIGNEE_NOT_MEMBER' })
  @ApiResponse({ status: 409, description: 'RUN_CLOSED · RUN_NOT_MANUAL' })
  bulk(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Body() dto: BulkUpdateResultsDto,
  ) {
    return this.results.bulkUpdate(m, projectId, runId, dto);
  }

  @Get(':resultId')
  @ApiOperation({
    summary:
      'One test of the run: case snapshot, steps, attachments, comments (any member)',
  })
  @ApiResponse({ status: 404, description: 'RESULT_NOT_FOUND' })
  get(
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Param('resultId', resultIdPipe) resultId: string,
  ) {
    return this.results.get(projectId, runId, resultId);
  }

  @Patch(':resultId')
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Mark the test (status, actual result, assignee, time spent) (member+)',
  })
  @ApiResponse({ status: 400, description: 'ASSIGNEE_NOT_MEMBER' })
  @ApiResponse({ status: 404, description: 'RESULT_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'RUN_CLOSED · RUN_NOT_MANUAL' })
  update(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Param('resultId', resultIdPipe) resultId: string,
    @Body() dto: UpdateResultDto,
  ) {
    return this.results.update(m, projectId, runId, resultId, dto);
  }

  @Patch(':resultId/steps/:stepId')
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Mark one step (member+). A failed / blocked step, or all steps done, sets the test status too. Returns the test.',
  })
  @ApiResponse({
    status: 404,
    description: 'RESULT_NOT_FOUND · STEP_NOT_FOUND',
  })
  @ApiResponse({ status: 409, description: 'RUN_CLOSED · RUN_NOT_MANUAL' })
  updateStep(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Param('resultId', resultIdPipe) resultId: string,
    @Param('stepId', stepIdPipe) stepId: string,
    @Body() dto: UpdateStepDto,
  ) {
    return this.results.updateStep(m, projectId, runId, resultId, stepId, dto);
  }

  // ---- attachments ----

  @Post(':resultId/attachments')
  @RequireRole('member')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 },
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
          description:
            'Image, video, PDF, TXT/LOG/CSV/MD, JSON/HAR or ZIP — max 25 MB',
        },
        stepId: { type: 'string', format: 'uuid' },
      },
    },
  })
  @ApiOperation({
    summary:
      'Attach evidence to the test or one of its steps (member+, ≤ 20 per test)',
  })
  @ApiResponse({ status: 400, description: 'FILE_REQUIRED · UNSUPPORTED_FILE' })
  @ApiResponse({
    status: 404,
    description: 'RESULT_NOT_FOUND · STEP_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description: 'RUN_CLOSED · RUN_NOT_MANUAL · TOO_MANY_ATTACHMENTS',
  })
  @ApiResponse({ status: 413, description: 'PAYLOAD_TOO_LARGE (over 25 MB)' })
  upload(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Param('resultId', resultIdPipe) resultId: string,
    @UploadedFile() file: Upload | undefined,
    @Body() dto: UploadAttachmentDto,
  ) {
    return this.evidence.upload(
      m,
      projectId,
      runId,
      resultId,
      file,
      dto.stepId,
    );
  }

  @Get(':resultId/attachments/:attachmentId')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', "default-src 'none'; sandbox")
  @Header('Cache-Control', 'private, max-age=3600')
  @ApiOperation({
    summary:
      'The file itself (images/videos/PDF/text open inline, others download) (any member)',
  })
  @ApiResponse({ status: 404, description: 'ATTACHMENT_NOT_FOUND' })
  async download(
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Param('resultId', resultIdPipe) resultId: string,
    @Param('attachmentId', attachmentIdPipe) attachmentId: string,
  ) {
    const f = await this.evidence.download(
      projectId,
      runId,
      resultId,
      attachmentId,
    );
    return new StreamableFile(f.stream, {
      type: f.type,
      length: f.length,
      disposition: f.disposition,
    });
  }

  @Delete(':resultId/attachments/:attachmentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequireRole('member')
  @ApiOperation({ summary: 'Remove a file (its uploader, or admin+)' })
  @ApiResponse({ status: 403, description: 'NOT_YOUR_ATTACHMENT' })
  @ApiResponse({ status: 404, description: 'ATTACHMENT_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'RUN_CLOSED · RUN_NOT_MANUAL' })
  async removeAttachment(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Param('resultId', resultIdPipe) resultId: string,
    @Param('attachmentId', attachmentIdPipe) attachmentId: string,
  ) {
    await this.evidence.deleteAttachment(
      m,
      projectId,
      runId,
      resultId,
      attachmentId,
    );
  }

  // ---- comments ----

  @Get(':resultId/comments')
  @ApiOperation({ summary: 'Comments on the test, oldest first (any member)' })
  @ApiResponse({ status: 404, description: 'RESULT_NOT_FOUND' })
  comments(
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Param('resultId', resultIdPipe) resultId: string,
  ) {
    return this.evidence.listComments(projectId, runId, resultId);
  }

  @Post(':resultId/comments')
  @RequireRole('member')
  @ApiOperation({
    summary: 'Comment on the test (member+; also on completed runs)',
  })
  @ApiResponse({ status: 404, description: 'RESULT_NOT_FOUND' })
  addComment(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Param('resultId', resultIdPipe) resultId: string,
    @Body() dto: CommentDto,
  ) {
    return this.evidence.addComment(m, projectId, runId, resultId, dto.body);
  }

  @Patch(':resultId/comments/:commentId')
  @RequireRole('member')
  @ApiOperation({ summary: 'Edit your comment' })
  @ApiResponse({ status: 403, description: 'NOT_YOUR_COMMENT' })
  @ApiResponse({ status: 404, description: 'COMMENT_NOT_FOUND' })
  editComment(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Param('resultId', resultIdPipe) resultId: string,
    @Param('commentId', commentIdPipe) commentId: string,
    @Body() dto: CommentDto,
  ) {
    return this.evidence.editComment(
      m,
      projectId,
      runId,
      resultId,
      commentId,
      dto.body,
    );
  }

  @Delete(':resultId/comments/:commentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequireRole('member')
  @ApiOperation({ summary: 'Delete a comment (its author, or admin+)' })
  @ApiResponse({ status: 403, description: 'NOT_YOUR_COMMENT' })
  @ApiResponse({ status: 404, description: 'COMMENT_NOT_FOUND' })
  async removeComment(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Param('resultId', resultIdPipe) resultId: string,
    @Param('commentId', commentIdPipe) commentId: string,
  ) {
    await this.evidence.deleteComment(m, projectId, runId, resultId, commentId);
  }
}
