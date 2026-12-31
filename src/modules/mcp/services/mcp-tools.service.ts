import { Injectable, Logger } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { AppException } from '../../../common/app.exception';
import { isoDates } from '../../../common/http/response.interceptor';
import { allowedCommands, findTool } from '../mcp.catalog';
import type { McpContext, Outcome, ToolDef } from '../mcp.tool-kit';
import { McpRepository } from '../repositories/mcp.repository';
import { McpInsightTools } from './mcp-insight-tools.service';
import { McpPlanningTools } from './mcp-planning-tools.service';
import { McpRunGroupTools } from './mcp-run-group-tools.service';
import { McpRunTools } from './mcp-run-tools.service';
import { McpSiteTools } from './mcp-site-tools.service';
import { McpTestTools } from './mcp-test-tools.service';
import { McpTrackingTools } from './mcp-tracking-tools.service';

export type { McpContext } from '../mcp.tool-kit';

/** May this caller use that tool (and, for a multi-command tool, that command)? */
export const toolAllowed = (
  ctx: McpContext,
  name: string,
  command?: unknown,
) => {
  const allowed = allowedCommands(name, ctx.permission, ctx.disabledTools);
  const tool = findTool(name);
  if (!tool || !allowed.length) return false;
  if (tool.commands.length === 1) return true;
  return allowed.some((c) => c.name === command);
};

/**
 * The MCP server: one tool per kind of data, each taking a `command`. Every command calls the same
 * services as the REST API, with the membership of the token's creator, and writes one audit_log entry.
 */
@Injectable()
export class McpToolsService {
  private readonly logger = new Logger(McpToolsService.name);

  constructor(
    private readonly testTools: McpTestTools,
    private readonly runTools: McpRunTools,
    private readonly trackingTools: McpTrackingTools,
    private readonly insightTools: McpInsightTools,
    private readonly siteTools: McpSiteTools,
    private readonly runGroupTools: McpRunGroupTools,
    private readonly planningTools: McpPlanningTools,
    private readonly repo: McpRepository,
  ) {}

  /** A server exposing only the tools and commands this caller may use. */
  server(ctx: McpContext): McpServer {
    const server = new McpServer(
      { name: 'veriqa', version: '2.0.0' },
      { capabilities: { tools: {} } },
    );
    const defs = [
      ...this.testTools.tools(ctx),
      ...this.runTools.tools(ctx),
      ...this.trackingTools.tools(ctx),
      ...this.insightTools.tools(ctx),
      ...this.siteTools.tools(ctx),
      ...this.runGroupTools.tools(ctx),
      ...this.planningTools.tools(ctx),
    ];
    for (const def of defs) this.register(server, ctx, def);
    return server;
  }

  private register(server: McpServer, ctx: McpContext, def: ToolDef) {
    const tool = findTool(def.name)!;
    const allowed = allowedCommands(
      def.name,
      ctx.permission,
      ctx.disabledTools,
    );
    if (!allowed.length) return;
    const single = tool.commands.length === 1;
    const names = allowed.map((c) => c.name) as [string, ...string[]];

    const inputSchema: z.ZodRawShape = single
      ? def.shape
      : {
          command: z
            .enum(names)
            .describe(
              'Operation to perform. ' +
                allowed.map((c) => `${c.name}: ${c.description}`).join(' | '),
            ),
          ...def.shape,
        };
    const readOnly = allowed.every((c) => c.access === 'read');

    server.registerTool(
      def.name,
      {
        description: single
          ? tool.description
          : `${tool.description} CLI-style: pass "command" plus the arguments it needs; each argument says which commands use it.`,
        inputSchema,
        annotations: {
          readOnlyHint: readOnly,
          destructiveHint: !readOnly && names.includes('delete'),
          openWorldHint: false,
        },
      },
      (args: Record<string, unknown>) => {
        const command = single ? tool.commands[0].name : String(args.command);
        const action = single ? def.name : `${def.name}.${command}`;
        return this.run(ctx, action, () => def.handlers[command](args));
      },
    );
  }

  /** One audit_log entry per call, including refused and failed ones. */
  async log(ctx: McpContext, tool: string, ok: boolean, detail: string) {
    await this.repo.logCall({
      workspaceId: ctx.membership.workspaceId,
      userId: ctx.membership.userId,
      apiTokenId: ctx.token.id,
      action: `mcp.${tool.slice(0, 60)}`,
      metadata: {
        ok,
        detail: detail.slice(0, 300),
        client: ctx.client.slice(0, 120),
        tokenName: ctx.token.name,
      },
    });
  }

  private async run(
    ctx: McpContext,
    action: string,
    work: () => Promise<Outcome>,
  ): Promise<CallToolResult> {
    try {
      const { data, detail } = await work();
      await this.log(ctx, action, true, detail);
      return {
        content: [{ type: 'text', text: JSON.stringify(isoDates(data)) }],
      };
    } catch (e) {
      let message = 'INTERNAL_ERROR: Something went wrong.';
      if (e instanceof AppException) message = `${e.code}: ${e.message}`;
      else this.logger.error(e instanceof Error ? e.stack : String(e));
      await this.log(ctx, action, false, message);
      return { isError: true, content: [{ type: 'text', text: message }] };
    }
  }
}
