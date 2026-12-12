import { Controller, Delete, Get, Post, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../../../common/auth.decorators';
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
  constructor(private readonly mcp: McpService) {}

  @Post()
  @ApiOperation({
    summary: 'MCP Streamable HTTP endpoint (Authorization: Bearer vq_live_…)',
  })
  @ApiResponse({ status: 401, description: 'INVALID_API_TOKEN' })
  @ApiResponse({
    status: 403,
    description: 'MCP_DISABLED, INSUFFICIENT_TOKEN_SCOPE',
  })
  handle(@Req() req: Request, @Res() res: Response) {
    return this.mcp.handle(req, res);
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
