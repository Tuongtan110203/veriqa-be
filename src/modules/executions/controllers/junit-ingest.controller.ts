import {
  Body,
  Controller,
  Param,
  Post,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AnyFilesInterceptor } from '@nestjs/platform-express';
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
import { JunitRunDto } from '../dto/junit.dto';
import { JUNIT_FORM, junitUpload } from '../junit-upload';
import type { UploadedFile as Upload } from '../services/evidence.service';
import { JunitImportService } from '../services/junit-import.service';

@ApiTags('ingest')
@ApiBearerAuth()
@Public()
@UseGuards(ApiTokenGuard)
@RequireScope('results:write')
@ApiParam({ name: 'projectId', format: 'uuid' })
@ApiResponse({ status: 401, description: 'INVALID_API_TOKEN' })
@ApiResponse({ status: 403, description: 'INSUFFICIENT_TOKEN_SCOPE' })
@ApiResponse({ status: 404, description: 'PROJECT_NOT_FOUND' })
@Controller('ingest/projects/:projectId/junit')
export class JunitIngestController {
  constructor(private readonly junit: JunitImportService) {}

  @Post()
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: JUNIT_FORM })
  @UseInterceptors(AnyFilesInterceptor(junitUpload))
  @ApiOperation({
    summary:
      'Send JUnit XML reports from CI in one call: they become one finished automated run (API token)',
  })
  @ApiResponse({
    status: 400,
    description:
      'FILE_REQUIRED · JUNIT_INVALID · JUNIT_EMPTY · JUNIT_TOO_MANY_TESTS',
  })
  @ApiResponse({ status: 413, description: 'JUNIT_TOO_LARGE' })
  save(
    @CurrentApiToken() token: AuthenticatedApiToken,
    @Param('projectId') projectId: string,
    @UploadedFiles() files: Upload[] | undefined,
    @Body() dto: JunitRunDto,
  ) {
    return this.junit.fromCi(token, projectId, files, dto);
  }
}
