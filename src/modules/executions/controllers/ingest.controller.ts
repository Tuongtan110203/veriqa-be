import {
  Body,
  Controller,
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
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../../common/auth.decorators';
import {
  ApiTokenGuard,
  CurrentApiToken,
  RequireScope,
} from '../../api-tokens/guards/api-token.guard';
import type { AuthenticatedApiToken } from '../../api-tokens/services/api-tokens.service';
import {
  FinishIngestRunDto,
  IngestResultsBatchDto,
  RunReportLinkDto,
  StartIngestRunDto,
  UploadIngestAttachmentDto,
} from '../dto/ingest.dto';
import { ExecutionErrors } from '../executions.errors';
import {
  MAX_ATTACHMENT_BYTES,
  type UploadedFile as Upload,
} from '../services/evidence.service';
import { IngestService } from '../services/ingest.service';
import { runIdPipe } from './runs.controller';

const resultIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => ExecutionErrors.resultNotFound(),
});

@ApiTags('ingest')
@ApiBearerAuth()
@Public()
@UseGuards(ApiTokenGuard)
@RequireScope('results:write')
@ApiParam({ name: 'projectId', format: 'uuid' })
@ApiResponse({ status: 401, description: 'INVALID_API_TOKEN' })
@ApiResponse({ status: 403, description: 'INSUFFICIENT_TOKEN_SCOPE' })
@ApiResponse({ status: 404, description: 'PROJECT_NOT_FOUND' })
@Controller('ingest/projects/:projectId/runs')
export class IngestController {
  constructor(private readonly ingest: IngestService) {}

  @Post()
  @ApiOperation({ summary: 'Start an automated CI run (API token)' })
  startRun(
    @CurrentApiToken() token: AuthenticatedApiToken,
    @Param('projectId') projectId: string,
    @Body() dto: StartIngestRunDto,
  ) {
    return this.ingest.startRun(token, projectId, dto);
  }

  @Put('report')
  @ApiOperation({
    summary:
      'Link the Allure report of a CI job to the runs it sent (found by ciUrl)',
  })
  @ApiResponse({
    status: 404,
    description: 'RUN_NOT_FOUND (no run has this ciUrl) · PROJECT_NOT_FOUND',
  })
  linkReport(
    @Param('projectId') projectId: string,
    @Body() dto: RunReportLinkDto,
  ) {
    return this.ingest.linkReport(projectId, dto);
  }

  @Post(':runId/results')
  @ApiParam({ name: 'runId', format: 'uuid' })
  @ApiOperation({
    summary: 'Upload a batch of automated test results (up to 200 per call)',
  })
  @ApiResponse({
    status: 409,
    description: 'RUN_NOT_AUTOMATED · RUN_CLOSED',
  })
  ingestResults(
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Body() dto: IngestResultsBatchDto,
  ) {
    return this.ingest.ingestResults(projectId, runId, dto);
  }

  @Post(':runId/results/:resultId/attachments')
  @ApiParam({ name: 'runId', format: 'uuid' })
  @ApiParam({ name: 'resultId', format: 'uuid' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
        kind: {
          type: 'string',
          enum: [
            'screenshot',
            'trace',
            'video',
            'log',
            'dom_snapshot',
            'other',
          ],
        },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_ATTACHMENT_BYTES } }),
  )
  @ApiOperation({
    summary: 'Upload screenshot, trace, video, or log for a CI test result',
  })
  uploadAttachment(
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Param('resultId', resultIdPipe) resultId: string,
    @UploadedFile() file: Upload | undefined,
    @Body() dto: UploadIngestAttachmentDto,
  ) {
    return this.ingest.uploadAttachment(
      projectId,
      runId,
      resultId,
      file,
      dto.kind,
    );
  }

  @Patch(':runId/finish')
  @ApiParam({ name: 'runId', format: 'uuid' })
  @ApiOperation({ summary: 'Finish an automated CI run and compute totals' })
  finishRun(
    @Param('projectId') projectId: string,
    @Param('runId', runIdPipe) runId: string,
    @Body() dto: FinishIngestRunDto,
  ) {
    return this.ingest.finishRun(projectId, runId, dto);
  }
}
