import { Body, Controller, Get, Post, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../../../common/auth.decorators';
import { OAuthProtocolError } from '../oauth.errors';
import { OAuthService } from '../services/oauth.service';

/**
 * The protocol side of OAuth, called by MCP clients. Answers follow the RFCs, not the API envelope
 * (hence @Res); bodies are read as plain objects because clients add fields of their own.
 */
@ApiTags('oauth')
@Public()
@Controller()
export class OAuthController {
  constructor(private readonly oauth: OAuthService) {}

  @Get([
    '.well-known/oauth-protected-resource',
    '.well-known/oauth-protected-resource/mcp',
  ])
  @ApiOperation({ summary: 'Where MCP clients learn who signs people in' })
  resource(@Res() res: Response) {
    res.json(this.oauth.resourceMetadata());
  }

  @Get('.well-known/oauth-authorization-server')
  @ApiOperation({ summary: 'OAuth endpoints and capabilities (RFC 8414)' })
  server(@Res() res: Response) {
    res.json(this.oauth.serverMetadata());
  }

  @Post('oauth/register')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Register an MCP client (RFC 7591)' })
  register(@Body() body: Record<string, unknown>, @Res() res: Response) {
    return this.answer(res, 201, () => this.oauth.register(body ?? {}));
  }

  @Get('oauth/authorize')
  @ApiOperation({ summary: 'Start signing in: sends the browser to consent' })
  async authorize(
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
  ) {
    res.redirect(302, await this.oauth.authorize(query));
  }

  @Post('oauth/token')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Exchange a code or a refresh token' })
  token(@Body() body: Record<string, unknown>, @Res() res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.answer(res, 200, () => this.oauth.token(body ?? {}));
  }

  private async answer(
    res: Response,
    status: number,
    work: () => Promise<object>,
  ) {
    try {
      res.status(status).json(await work());
    } catch (e) {
      if (!(e instanceof OAuthProtocolError)) throw e;
      res.status(400).json({ error: e.code, error_description: e.message });
    }
  }
}
