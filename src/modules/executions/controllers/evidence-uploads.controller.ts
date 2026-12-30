import {
  Controller,
  Param,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../../common/auth.decorators';
import { EvidenceUploadGuard } from '../guards/evidence-upload.guard';
import {
  MAX_ATTACHMENT_BYTES,
  type UploadedFile as Upload,
} from '../services/evidence.service';
import { EvidenceUploadsService } from '../services/evidence-uploads.service';

@ApiTags('uploads')
@Public()
@UseGuards(EvidenceUploadGuard)
@Controller('uploads/evidence')
export class EvidenceUploadsController {
  constructor(private readonly uploads: EvidenceUploadsService) {}

  @Post(':token')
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
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOperation({
    summary:
      'Send one evidence file to a one-time link from the MCP tool `results` attachments_upload (no other sign-in)',
  })
  @ApiResponse({ status: 400, description: 'FILE_REQUIRED' })
  @ApiResponse({ status: 403, description: 'INSUFFICIENT_ROLE' })
  @ApiResponse({
    status: 404,
    description: 'UPLOAD_LINK_INVALID · RESULT_NOT_FOUND · STEP_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description: 'RUN_CLOSED · TOO_MANY_ATTACHMENTS',
  })
  @ApiResponse({ status: 413, description: 'PAYLOAD_TOO_LARGE (over 25 MB)' })
  upload(
    @Param('token') token: string,
    @UploadedFile() file: Upload | undefined,
  ) {
    return this.uploads.redeem(token, file);
  }
}
