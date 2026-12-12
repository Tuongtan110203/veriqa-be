import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { WorkspaceRoleGuard } from '../../workspaces/guards/workspace-role.guard';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import { ApiTokenErrors } from '../api-tokens.errors';
import { CreateApiTokenDto, ListApiTokensQuery } from '../dto/api-tokens.dto';
import { ApiTokensService } from '../services/api-tokens.service';

const tokenIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => ApiTokenErrors.notFound(),
});

@ApiTags('api-tokens')
@ApiCookieAuth()
@ApiParam({ name: 'workspaceId', format: 'uuid' })
@UseGuards(WorkspaceRoleGuard)
@Controller('workspaces/:workspaceId/api-tokens')
export class ApiTokensController {
  constructor(private readonly service: ApiTokensService) {}

  @Get()
  @RequireRole('member')
  @ApiOperation({
    summary: 'List active API tokens in the workspace, paginated (member+)',
  })
  list(
    @Param('workspaceId') workspaceId: string,
    @Query() q: ListApiTokensQuery,
  ) {
    return this.service.list(workspaceId, q);
  }

  @Post()
  @RequireRole('admin')
  @ApiOperation({
    summary:
      'Create an API token (admin+). The raw token is returned once and never stored.',
  })
  @ApiResponse({ status: 404, description: 'PROJECT_NOT_FOUND' })
  create(@CurrentMembership() m: Membership, @Body() dto: CreateApiTokenDto) {
    return this.service.create(m, dto);
  }

  @Delete(':tokenId')
  @RequireRole('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Revoke an API token (admin+)' })
  @ApiResponse({ status: 404, description: 'API_TOKEN_NOT_FOUND' })
  revoke(
    @Param('workspaceId') workspaceId: string,
    @Param('tokenId', tokenIdPipe) tokenId: string,
  ) {
    return this.service.revoke(workspaceId, tokenId);
  }
}
