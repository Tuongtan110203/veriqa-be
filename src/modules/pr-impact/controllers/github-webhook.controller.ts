import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../../common/auth.decorators';
import { PrWebhookService } from '../services/pr-webhook.service';

@ApiTags('webhooks')
@Controller('webhooks/github')
export class GithubWebhookController {
  constructor(private readonly webhooks: PrWebhookService) {}

  @Public()
  @Post(':projectId')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Called by GitHub; authenticated by its HMAC signature',
  })
  @ApiResponse({ status: 401, description: 'WEBHOOK_SIGNATURE_INVALID' })
  receive(
    @Param('projectId') projectId: string,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Headers('x-github-event') event: string | undefined,
    @Req() req: RawBodyRequest<Request>,
    // not a DTO: GitHub's payload has hundreds of fields and only two matter
    @Body() body: Record<string, unknown>,
  ) {
    return this.webhooks.receive(
      projectId,
      signature,
      event,
      req.rawBody,
      body,
    );
  }
}
