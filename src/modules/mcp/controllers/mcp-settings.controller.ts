import { Body, Controller, Get, Patch, Query, UseGuards } from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { WorkspaceRoleGuard } from '../../workspaces/guards/workspace-role.guard';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import { ListMcpActivityQuery, UpdateMcpSettingsDto } from '../dto/mcp.dto';
import { McpSettingsService } from '../services/mcp-settings.service';
import { RequireFeature } from '../../workspaces/plan-features';

@ApiTags('mcp')
@ApiCookieAuth()
@ApiParam({ name: 'workspaceId', format: 'uuid' })
@UseGuards(WorkspaceRoleGuard)
@Controller('workspaces/:workspaceId/mcp')
export class McpSettingsController {
  constructor(private readonly settings: McpSettingsService) {}

  @Get()
  @ApiOperation({ summary: 'MCP server settings and tools (any member)' })
  get(@CurrentMembership() m: Membership) {
    return this.settings.view(m.workspaceId);
  }

  @Patch()
  @RequireFeature('integrations')
  @RequireRole('admin')
  @ApiOperation({ summary: 'Turn the MCP server on/off, limit it (admin+)' })
  update(
    @CurrentMembership() m: Membership,
    @Body() dto: UpdateMcpSettingsDto,
  ) {
    return this.settings.update(m, dto);
  }

  @Get('activity')
  @RequireRole('admin')
  @ApiOperation({ summary: 'Recent MCP tool calls, newest first (admin+)' })
  activity(
    @CurrentMembership() m: Membership,
    @Query() q: ListMcpActivityQuery,
  ) {
    return this.settings.activity(m.workspaceId, q);
  }
}
