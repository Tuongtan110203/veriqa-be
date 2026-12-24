import {
  Controller,
  Delete,
  Get,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AppException } from '../../../common/app.exception';
import { Public } from '../../../common/auth.decorators';
import { type AuthConfig, authConfig } from '../../../config/auth.config';
import { McpErrors } from '../mcp.errors';
import { McpService } from '../services/mcp.service';

/**
 * The MCP endpoint. Speaks JSON-RPC, so successful responses are not wrapped in the API envelope;
 * authentication errors still are. Authenticated by API token, not by the session cookie.
 */
@ApiTags('mcp')
@Public()
@Controller('mcp')
export class McpController {
  constructor(
    private readonly mcp: McpService,
    @Inject(authConfig.KEY) private readonly auth: AuthConfig,
  ) {}

  @Post()
  @ApiOperation({
    summary: 'MCP Streamable HTTP endpoint (Authorization: Bearer vq_live_…)',
  })
  @ApiResponse({ status: 401, description: 'INVALID_API_TOKEN' })
  @ApiResponse({
    status: 403,
    description:
      'MCP_DISABLED, INSUFFICIENT_TOKEN_SCOPE, PLAN_FEATURE_REQUIRED',
  })
  async handle(@Req() req: Request, @Res() res: Response) {
    try {
      await this.mcp.handle(req, res);
    } catch (e) {
      // tells an MCP client where to sign in (RFC 9728)
      if (e instanceof AppException && e.getStatus() === 401)
        res.setHeader(
          'WWW-Authenticate',
          `Bearer resource_metadata="${this.auth.apiUrl}/.well-known/oauth-protected-resource"`,
        );
      throw e;
    }
  }

  @Get()
  @ApiResponse({ status: 405, description: 'METHOD_NOT_ALLOWED' })
  stream(): never {
    throw McpErrors.methodNotAllowed();
  }

  @Delete()
  @ApiResponse({ status: 405, description: 'METHOD_NOT_ALLOWED' })
  endSession(): never {
    throw McpErrors.methodNotAllowed();
  }
}
