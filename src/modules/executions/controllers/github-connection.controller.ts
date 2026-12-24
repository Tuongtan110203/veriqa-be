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
  ConnectGithubTokenDto,
  GithubOAuthStartQueryDto,
} from '../dto/github-connection.dto';
import { GithubConnectionService } from '../services/github-connection.service';
import { RequireFeature } from '../../workspaces/plan-features';

@ApiTags('runs')
@ApiCookieAuth()
@ApiParam({ name: 'workspaceId', format: 'uuid' })
@UseGuards(WorkspaceRoleGuard)
@Controller('workspaces/:workspaceId/github')
export class GithubConnectionController {
  constructor(private readonly service: GithubConnectionService) {}

  @Get()
  @RequireRole('viewer')
  @ApiOperation({
    summary: 'Get workspace GitHub account connection status (member+)',
  })
  get(@Param('workspaceId') workspaceId: string) {
    return this.service.get(workspaceId);
  }

  @Post('token')
  @RequireFeature('integrations')
  @RequireRole('admin')
  @ApiOperation({
    summary:
      'Connect GitHub account to workspace using a Personal Access Token (admin+)',
  })
  @ApiResponse({ status: 502, description: 'GITHUB_API_ERROR' })
  connectWithToken(
    @CurrentMembership() m: Membership,
    @Body() dto: ConnectGithubTokenDto,
  ) {
    return this.service.connectWithToken(m, dto.token);
  }

  @Delete()
  @RequireRole('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Disconnect workspace GitHub account (admin+)' })
  @ApiResponse({ status: 404, description: 'GITHUB_NOT_CONNECTED' })
  disconnect(@Param('workspaceId') workspaceId: string) {
    return this.service.disconnect(workspaceId);
  }

  @Get('oauth/start')
  @RequireFeature('integrations')
  @RequireRole('admin')
  @ApiOperation({
    summary: 'Get GitHub OAuth authorize URL for direct connect (admin+)',
  })
  @ApiResponse({ status: 400, description: 'GITHUB_OAUTH_NOT_CONFIGURED' })
  oauthStart(
    @CurrentMembership() m: Membership,
    @Query() q: GithubOAuthStartQueryDto,
  ) {
    return this.service.buildOAuthStartUrl(m, q.returnTo);
  }

  @Get('repos')
  @RequireFeature('integrations')
  @RequireRole('member')
  @ApiOperation({
    summary: 'List GitHub repositories accessible by the connected account',
  })
  @ApiResponse({ status: 404, description: 'GITHUB_NOT_CONNECTED' })
  listRepos(@Param('workspaceId') workspaceId: string) {
    return this.service.listRepos(workspaceId);
  }

  @Get('repos/:owner/:repo/workflows')
  @RequireFeature('integrations')
  @RequireRole('member')
  @ApiOperation({
    summary: 'List GitHub Actions workflows in a repository',
  })
  listRepoWorkflows(
    @Param('workspaceId') workspaceId: string,
    @Param('owner') owner: string,
    @Param('repo') repo: string,
  ) {
    return this.service.listRepoWorkflows(workspaceId, owner, repo);
  }

  @Get('repos/:owner/:repo/branches')
  @RequireFeature('integrations')
  @RequireRole('member')
  @ApiOperation({
    summary: 'List branches in a repository',
  })
  listRepoBranches(
    @Param('workspaceId') workspaceId: string,
    @Param('owner') owner: string,
    @Param('repo') repo: string,
  ) {
    return this.service.listRepoBranches(workspaceId, owner, repo);
  }
}

@ApiTags('runs')
@Controller('github')
export class GithubOAuthController {
  constructor(private readonly service: GithubConnectionService) {}

  @Public()
  @Get('oauth/callback')
  @ApiOperation({
    summary: 'Handle GitHub OAuth callback and redirect back to Veriqa UI',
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
