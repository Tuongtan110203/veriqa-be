import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../../common/auth.decorators';
import { WorkspaceRoleGuard } from '../../workspaces/guards/workspace-role.guard';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import {
  ConnectNotionTokenDto,
  ListNotionPagesQueryDto,
  NotionOAuthStartQueryDto,
} from '../dto/notion.dto';
import { NotionConnectionService } from '../services/notion-connection.service';
import { RequireFeature } from '../../workspaces/plan-features';

@ApiTags('requirements')
@ApiCookieAuth()
@ApiParam({ name: 'workspaceId', format: 'uuid' })
@UseGuards(WorkspaceRoleGuard)
@Controller('workspaces/:workspaceId/notion')
export class NotionConnectionController {
  constructor(private readonly service: NotionConnectionService) {}

  @Get()
  @RequireRole('viewer')
  @ApiOperation({
    summary: 'Get workspace Notion connection status (viewer+)',
  })
  get(@Param('workspaceId') workspaceId: string) {
    return this.service.get(workspaceId);
  }

  @Post('token')
  @RequireFeature('integrations')
  @RequireRole('admin')
  @ApiOperation({
    summary:
      'Connect Notion workspace using an Internal Integration Token (admin+)',
  })
  @ApiResponse({ status: 502, description: 'NOTION_API_ERROR' })
  connectWithToken(
    @CurrentMembership() m: Membership,
    @Body() dto: ConnectNotionTokenDto,
  ) {
    return this.service.connectWithToken(m, dto.token);
  }

  @Delete()
  @RequireRole('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Disconnect workspace Notion integration (admin+)' })
  @ApiResponse({ status: 404, description: 'NOTION_NOT_CONNECTED' })
  disconnect(@Param('workspaceId') workspaceId: string) {
    return this.service.disconnect(workspaceId);
  }

  @Get('oauth/start')
  @RequireFeature('integrations')
  @RequireRole('admin')
  @ApiOperation({
    summary: 'Get Notion OAuth authorize URL for direct connect (admin+)',
  })
  @ApiResponse({ status: 400, description: 'NOTION_OAUTH_NOT_CONFIGURED' })
  oauthStart(
    @CurrentMembership() m: Membership,
    @Query() q: NotionOAuthStartQueryDto,
  ) {
    return this.service.buildOAuthStartUrl(m, q.returnTo);
  }

  @Get('pages')
  @RequireFeature('integrations')
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Search and list Notion pages accessible by the connected token (member+)',
  })
  @ApiResponse({ status: 404, description: 'NOTION_NOT_CONNECTED' })
  listPages(
    @CurrentMembership() m: Membership,
    @Query() q: ListNotionPagesQueryDto,
  ) {
    return this.service.listPages(m, q.q, q.projectId);
  }

  @Get('pages/:pageId')
  @RequireFeature('integrations')
  @RequireRole('member')
  @ApiOperation({
    summary: 'Preview a Notion page rendered as Markdown excerpt (member+)',
  })
  @ApiResponse({
    status: 404,
    description: 'NOTION_NOT_CONNECTED · NOTION_PAGE_NOT_FOUND',
  })
  previewPage(
    @Param('workspaceId') workspaceId: string,
    @Param('pageId') pageId: string,
  ) {
    return this.service.previewPage(workspaceId, pageId);
  }
}

@ApiTags('requirements')
@Controller('notion')
export class NotionOAuthController {
  constructor(private readonly service: NotionConnectionService) {}

  @Public()
  @Get('oauth/callback')
  @ApiOperation({
    summary: 'Handle Notion OAuth callback and redirect back to Veriqa UI',
  })
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Res() res: Response,
  ) {
    const redirectUrl = await this.service.handleOAuthCallback({
      code,
      state,
      error,
    });
    res.redirect(redirectUrl);
  }
}
