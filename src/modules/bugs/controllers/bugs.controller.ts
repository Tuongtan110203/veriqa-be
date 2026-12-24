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
import { MAX_ATTACHMENT_BYTES } from '../../storage/file-types';
import { BugErrors } from '../bugs.errors';
import {
  BugDraftQuery,
  CreateBugCommentDto,
  CreateBugDto,
  ListBugsQuery,
  UpdateBugDto,
} from '../dto/bugs.dto';
import {
  BugAttachmentsService,
  type UploadedBugFile,
} from '../services/bug-attachments.service';
import { BugsService } from '../services/bugs.service';

const bugId = new ParseUUIDPipe({
  exceptionFactory: () => BugErrors.notFound(),
});
const attachmentId = new ParseUUIDPipe({
  exceptionFactory: () => BugErrors.attachmentNotFound(),
});
const commentId = new ParseUUIDPipe({
  exceptionFactory: () => BugErrors.commentNotFound(),
});

@ApiTags('bugs')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/bugs')
export class BugsController {
  constructor(
    private readonly bugs: BugsService,
    private readonly files: BugAttachmentsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List bugs, newest first (any member)' })
  list(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Query() q: ListBugsQuery,
  ) {
    return this.bugs.list(m, projectId, q);
  }

  @Post()
  @RequireRole('member')
  @ApiOperation({ summary: 'Report a bug (member+)' })
  @ApiResponse({
    status: 400,
    description: 'BUG_TITLE_REQUIRED, BUG_ASSIGNEE_NOT_MEMBER',
  })
  @ApiResponse({ status: 404, description: 'BUG_SOURCE_NOT_FOUND' })
  create(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: CreateBugDto,
  ) {
    return this.bugs.create(m, projectId, dto);
  }

  // before ':bugId', or 'draft' would be read as an id
  @Get('draft')
  @RequireRole('member')
  @ApiOperation({
    summary: 'What a report from a failure starts with (member+)',
  })
  @ApiResponse({ status: 404, description: 'BUG_SOURCE_NOT_FOUND' })
  draft(
    @Param('projectId') projectId: string,
    @CurrentMembership() m: Membership,
    @Query() q: BugDraftQuery,
  ) {
    return this.bugs.draft(m, projectId, q);
  }

  @Get(':bugId')
  @ApiOperation({ summary: 'One bug with its comments (any member)' })
  @ApiResponse({ status: 404, description: 'BUG_NOT_FOUND' })
  get(
    @Param('projectId') projectId: string,
    @Param('bugId', bugId) id: string,
  ) {
    return this.bugs.get(projectId, id);
  }

  @Patch(':bugId')
  @RequireRole('member')
  @ApiOperation({ summary: 'Edit, assign or change status (member+)' })
  @ApiResponse({ status: 404, description: 'BUG_NOT_FOUND' })
  update(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('bugId', bugId) id: string,
    @Body() dto: UpdateBugDto,
  ) {
    return this.bugs.update(m, projectId, id, dto);
  }

  @Delete(':bugId')
  @RequireRole('member')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a bug (its reporter, or admin+)' })
  @ApiResponse({ status: 403, description: 'BUG_DELETE_NOT_ALLOWED' })
  remove(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('bugId', bugId) id: string,
  ) {
    return this.bugs.delete(m, projectId, id);
  }

  @Post(':bugId/attachments')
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
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOperation({ summary: 'Attach evidence, up to 25 MB (member+)' })
  @ApiResponse({
    status: 400,
    description:
      'BUG_FILE_REQUIRED, BUG_UNSUPPORTED_FILE, BUG_TOO_MANY_ATTACHMENTS',
  })
  upload(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('bugId', bugId) id: string,
    @UploadedFile() file: UploadedBugFile | undefined,
  ) {
    return this.files.upload(m, projectId, id, file);
  }

  @Get(':bugId/attachments/:attachmentId')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', "default-src 'none'; sandbox")
  @Header('Cache-Control', 'private, max-age=3600')
  @ApiOperation({ summary: 'The file itself (any member)' })
  @ApiResponse({ status: 404, description: 'BUG_ATTACHMENT_NOT_FOUND' })
  async download(
    @Param('projectId') projectId: string,
    @Param('bugId', bugId) id: string,
    @Param('attachmentId', attachmentId) file: string,
  ) {
    const f = await this.files.download(projectId, id, file);
    return new StreamableFile(f.stream, {
      type: f.type,
      length: f.length,
      disposition: f.disposition,
    });
  }

  @Delete(':bugId/attachments/:attachmentId')
  @RequireRole('member')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove evidence (its uploader, or admin+)' })
  @ApiResponse({ status: 403, description: 'BUG_DELETE_NOT_ALLOWED' })
  removeAttachment(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('bugId', bugId) id: string,
    @Param('attachmentId', attachmentId) file: string,
  ) {
    return this.files.delete(m, projectId, id, file);
  }

  @Post(':bugId/comments')
  @RequireRole('member')
  @ApiOperation({ summary: 'Comment on a bug (member+)' })
  comment(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('bugId', bugId) id: string,
    @Body() dto: CreateBugCommentDto,
  ) {
    return this.bugs.comment(m, projectId, id, dto);
  }

  @Delete(':bugId/comments/:commentId')
  @RequireRole('member')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a comment (its author, or admin+)' })
  @ApiResponse({ status: 404, description: 'BUG_COMMENT_NOT_FOUND' })
  removeComment(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('bugId', bugId) id: string,
    @Param('commentId', commentId) comment: string,
  ) {
    return this.bugs.deleteComment(m, projectId, id, comment);
  }
}
