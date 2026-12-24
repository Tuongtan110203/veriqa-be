import { Injectable } from '@nestjs/common';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { ApiTokenErrors } from '../../api-tokens/api-tokens.errors';
import { ApiTokensService } from '../../api-tokens/services/api-tokens.service';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service';
import { lowestPermission, type McpPermission } from '../mcp.catalog';
import { McpErrors } from '../mcp.errors';
import { McpSettingsService } from './mcp-settings.service';
import {
  type McpContext,
  McpToolsService,
  toolAllowed,
} from './mcp-tools.service';
import { PlanLimitsService } from '../../workspaces/services/plan-limits.service';

/**
 * Authenticates an MCP request and answers it. Stateless Streamable HTTP: a fresh server per request,
 * JSON responses, no sessions.
 */
@Injectable()
export class McpService {
  constructor(
    private readonly tokens: ApiTokensService,
    private readonly access: WorkspaceAccessService,
    private readonly settings: McpSettingsService,
    private readonly tools: McpToolsService,
    private readonly plans: PlanLimitsService,
  ) {}

  async handle(req: Request, res: Response) {
    const ctx = await this.context(req);

    // The server only registers allowed tools; record attempts at the others before it refuses them.
    const body = req.body as
      | {
          method?: string;
          params?: { name?: unknown; arguments?: { command?: unknown } };
        }
      | undefined;
    const called = body?.method === 'tools/call' ? body.params?.name : null;
    const command = body?.params?.arguments?.command;
    if (typeof called === 'string' && !toolAllowed(ctx, called, command))
      await this.tools.log(
        ctx,
        typeof command === 'string'
          ? `${called}.${command.slice(0, 30)}`
          : called,
        false,
        'Blocked: tool or command not allowed',
      );

    const server = this.tools.server(ctx);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }

  /**
   * What the caller may do = the lowest of: the workspace setting, the token's MCP scope, and the
   * current role of the person who created the token (viewers only read).
   */
  private async context(req: Request): Promise<McpContext> {
    const auth = req.headers.authorization;
    const raw = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!raw) throw ApiTokenErrors.invalidToken();
    const token = await this.tokens.authenticate(raw);

    const scoped: McpPermission | null = token.scopes.includes('mcp:write')
      ? 'write'
      : token.scopes.includes('mcp:run')
        ? 'run'
        : token.scopes.includes('mcp:read')
          ? 'read'
          : null;
    if (!scoped) throw McpErrors.scopeRequired();

    const settings = await this.settings.read(token.workspaceId);
    if (!settings.enabled) throw McpErrors.disabled();
    // the MCP server is part of the integrations of paid plans
    await this.plans.assertFeature(token.workspaceId, 'integrations');

    if (!token.createdBy) throw McpErrors.creatorNotMember();
    const membership = await this.access
      .require(token.workspaceId, token.createdBy)
      .catch(() => {
        throw McpErrors.creatorNotMember();
      });

    return {
      token,
      membership,
      permission: lowestPermission(
        settings.permission,
        scoped,
        membership.role === 'viewer' ? 'read' : 'write',
      ),
      disabledTools: settings.disabledTools,
      client: req.headers['user-agent'] ?? 'unknown client',
    };
  }
}
