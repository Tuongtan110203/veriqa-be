import { Injectable } from '@nestjs/common';
import { WithMeta } from '../../../common/http/api-response';
import type { Membership } from '../../workspaces/roles';
import type {
  ListMcpActivityQuery,
  UpdateMcpSettingsDto,
} from '../dto/mcp.dto';
import { MCP_SWITCHES, MCP_TOOLS, type McpPermission } from '../mcp.catalog';
import { McpRepository } from '../repositories/mcp.repository';

export type McpSettings = {
  enabled: boolean;
  permission: McpPermission;
  disabledTools: string[];
  updatedAt: string | null;
};

/** A workspace that never saved settings: the server is off. */
const DEFAULTS: McpSettings = {
  enabled: false,
  permission: 'read',
  disabledTools: [],
  updatedAt: null,
};

@Injectable()
export class McpSettingsService {
  constructor(private readonly repo: McpRepository) {}

  async read(workspaceId: string): Promise<McpSettings> {
    const saved = await this.repo.findSettings(workspaceId);
    if (!saved) return DEFAULTS;
    // Names from an older tool catalogue mean nothing any more.
    return {
      ...saved,
      disabledTools: saved.disabledTools.filter((n) =>
        MCP_SWITCHES.includes(n),
      ),
    };
  }

  /** Settings plus the tool catalogue the screen renders. */
  async view(workspaceId: string) {
    return { ...(await this.read(workspaceId)), tools: MCP_TOOLS };
  }

  async update(m: Membership, dto: UpdateMcpSettingsDto) {
    const current = await this.read(m.workspaceId);
    await this.repo.saveSettings(m.workspaceId, {
      enabled: dto.enabled ?? current.enabled,
      permission: dto.permission ?? current.permission,
      disabledTools: dto.disabledTools ?? current.disabledTools,
      updatedBy: m.userId,
    });
    return this.view(m.workspaceId);
  }

  async activity(workspaceId: string, q: ListMcpActivityQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const { items, total } = await this.repo.listActivity(workspaceId, {
      page,
      pageSize,
    });
    return new WithMeta(items, { page, pageSize, total });
  }
}
