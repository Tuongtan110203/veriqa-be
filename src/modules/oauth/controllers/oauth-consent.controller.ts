import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { type AuthUser, CurrentUser } from '../../../common/auth.decorators';
import { ConsentDto, ConsentQuery } from '../dto/oauth.dto';
import { OAuthService } from '../services/oauth.service';

/** The consent screen of the web app: the signed-in person decides. */
@ApiTags('oauth')
@ApiCookieAuth()
@ApiResponse({ status: 400, description: 'OAUTH_CLIENT_INVALID' })
@Controller('oauth/consent')
export class OAuthConsentController {
  constructor(private readonly oauth: OAuthService) {}

  @Get()
  @ApiOperation({ summary: 'Who is asking, and which workspaces can be given' })
  info(@CurrentUser() user: AuthUser, @Query() q: ConsentQuery) {
    return this.oauth.consentInfo(user.id, q);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Approve or refuse; returns where to send the browser',
  })
  @ApiResponse({ status: 403, description: 'OAUTH_NOT_ALLOWED' })
  decide(@CurrentUser() user: AuthUser, @Body() dto: ConsentDto) {
    return this.oauth.consent(user.id, dto);
  }
}
