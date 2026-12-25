import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { healStatus } from '../../../db/schema';
import { ScriptsService } from '../../automation/services/scripts.service';
import { ExplorerService } from '../../explorer/services/explorer.service';
import { HealingService } from '../../healing/services/healing.service';
import { PrImpactService } from '../../pr-impact/services/pr-impact.service';
import { VisualService } from '../../visual/services/visual.service';
import { McpErrors } from '../mcp.errors';
import {
  d,
  defineTool,
  type McpContext,
  need,
  pageArgs,
  pageOut,
  projectArg,
  type ToolDef,
  UUID_RE,
} from '../mcp.tool-kit';
import { McpLookupService } from './mcp-lookup.service';
import type { PlanFeature } from '../../workspaces/plan-features';
import { PlanLimitsService } from '../../workspaces/services/plan-limits.service';

const idArg = (what: string) =>
  z.string().max(300).optional().describe(d('get', what));

/** Ids that are not UUIDs would reach Postgres as invalid input. */
const uuid = (ref: string, what: string) => {
  if (!UUID_RE.test(ref.trim())) throw McpErrors.notFound(what, ref);
  return ref.trim();
};

/** Read-only tools: `scripts`, `healing`, `visual`, `pull_requests`, `explorations`. */
@Injectable()
export class McpInsightTools {
  constructor(
    private readonly scripts: ScriptsService,
    private readonly healing: HealingService,
    private readonly visual: VisualService,
    private readonly prImpact: PrImpactService,
    private readonly explorer: ExplorerService,
    private readonly find: McpLookupService,
    private readonly plans: PlanLimitsService,
  ) {}

  /** The project, if the workspace's plan includes the feature (403 PLAN_FEATURE_REQUIRED otherwise). */
  private async gated(ctx: McpContext, ref: string, feature: PlanFeature) {
    const p = await this.find.project(ctx, ref);
    await this.plans.assertFeature(ctx.token.workspaceId, feature);
    return p;
  }

  tools(ctx: McpContext): ToolDef[] {
    return [
      defineTool(
        'scripts',
        { project: projectArg, script: idArg('Script id or file path') },
        {
          list: async (a) => {
            const p = await this.find.project(ctx, a.project);
            const list = await this.scripts.list(p.id);
            return {
              data: list.map((s) => ({
                id: s.id,
                path: s.path,
                status: s.status,
                tests: s.testCases,
              })),
              detail: `${p.key}: ${list.length} scripts`,
            };
          },
          get: async (a) => {
            const p = await this.find.project(ctx, a.project);
            const ref = need(a.script, 'script', 'get').trim();
            let id = ref;
            if (!UUID_RE.test(ref)) {
              const found = (await this.scripts.list(p.id)).find(
                (s) => s.path === ref,
              );
              if (!found) throw McpErrors.notFound('script', ref);
              id = found.id;
            }
            const script = await this.scripts.get(p.id, id);
            return { data: script, detail: `${p.key}: ${script.path}` };
          },
        },
      ),
      defineTool(
        'healing',
        {
          project: projectArg,
          heal_event: idArg('Heal event id'),
          status: z
            .array(z.enum(healStatus.enumValues))
            .optional()
            .describe(d('list')),
        },
        {
          list: async (a) => {
            const p = await this.gated(ctx, a.project, 'selfHealing');
            const res = await this.healing.list(p.id, a.status);
            return {
              data: {
                counts: res.counts,
                events: res.items.map((e) => ({
                  id: e.id,
                  status: e.status,
                  broken_locator: e.brokenLocator,
                  top_confidence: e.topConfidence,
                })),
              },
              detail: `${p.key}: ${res.items.length} heal events`,
            };
          },
          get: async (a) => {
            const p = await this.gated(ctx, a.project, 'selfHealing');
            const id = uuid(
              need(a.heal_event, 'heal_event', 'get'),
              'heal event',
            );
            const h = await this.healing.get(p.id, id);
            return {
              data: { ...h, snapshot: h.snapshot?.slice(0, 4000) ?? null },
              detail: `${p.key}: heal ${id}`,
            };
          },
        },
      ),
      defineTool(
        'visual',
        {
          project: projectArg,
          snapshot: idArg('Snapshot id'),
          filter: z
            .enum(['review', 'rejected', 'approved', 'passed', 'all'])
            .optional()
            .describe(d('list')),
          ...pageArgs,
        },
        {
          list: async (a) => {
            const p = await this.gated(ctx, a.project, 'visualRegression');
            const res = await this.visual.list(p.id, {
              filter: a.filter,
              page: a.page,
              pageSize: a.per_page ?? 20,
            });
            return {
              data: pageOut(res.data, res.meta),
              detail: `${p.key}: ${res.data.length} visual checks`,
            };
          },
          get: async (a) => {
            const p = await this.gated(ctx, a.project, 'visualRegression');
            const snap = await this.visual.get(
              p.id,
              uuid(need(a.snapshot, 'snapshot', 'get'), 'snapshot'),
            );
            return { data: snap, detail: `${p.key}: ${snap.name}` };
          },
        },
      ),
      defineTool(
        'pull_requests',
        {
          project: projectArg,
          pull_request: idArg('Pull request number or id'),
          open_only: z.boolean().optional().describe(d('list', 'Default true')),
        },
        {
          list: async (a) => {
            const p = await this.find.project(ctx, a.project);
            const res = await this.prImpact.list(p.id, a.open_only ?? true);
            return {
              data: res,
              detail: `${p.key}: ${res.items.length} PRs`,
            };
          },
          get: async (a) => {
            const p = await this.find.project(ctx, a.project);
            const ref = need(a.pull_request, 'pull_request', 'get')
              .trim()
              .replace(/^#/, '');
            let id = ref;
            if (!UUID_RE.test(ref)) {
              const res = await this.prImpact.list(p.id, false);
              const hits = (res.connected ? res.items : []).filter(
                (pr) => String(pr.number) === ref,
              );
              if (!hits.length) throw McpErrors.notFound('pull request', ref);
              if (hits.length > 1)
                throw McpErrors.ambiguous(
                  'pull request',
                  ref,
                  hits.map((h) => h.id),
                );
              id = hits[0].id;
            }
            const pr = await this.prImpact.get(p.id, id);
            return { data: pr, detail: `${p.key} PR #${pr.number}` };
          },
        },
      ),
      defineTool(
        'explorations',
        { project: projectArg, exploration: idArg('Explorer run id') },
        {
          list: async (a) => {
            const p = await this.gated(ctx, a.project, 'aiExplorer');
            const { items: list } = await this.explorer.list(p.id);
            return {
              data: list,
              detail: `${p.key}: ${list.length} explorations`,
            };
          },
          get: async (a) => {
            const p = await this.gated(ctx, a.project, 'aiExplorer');
            const id = uuid(
              need(a.exploration, 'exploration', 'get'),
              'exploration',
            );
            const session = await this.explorer.get(p.id, id);
            return { data: session, detail: `${p.key}: exploration ${id}` };
          },
        },
      ),
    ];
  }
}
