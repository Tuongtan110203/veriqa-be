import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { healStatus } from '../../../db/schema';
import {
  GenerateScriptDto,
  UpdateScriptDto,
} from '../../automation/dto/scripts.dto';
import { ScriptGenerationService } from '../../automation/services/script-generation.service';
import { ScriptPrService } from '../../automation/services/script-pr.service';
import { ScriptsService } from '../../automation/services/scripts.service';
import { CreateExplorationDto } from '../../explorer/dto/explorer.dto';
import { ExplorerService } from '../../explorer/services/explorer.service';
import {
  UpdateHealingPolicyDto,
  VerifyHealDto,
} from '../../healing/dto/healing.dto';
import { HealingService } from '../../healing/services/healing.service';
import { UpdatePrSettingsDto } from '../../pr-impact/dto/pr-settings.dto';
import { ChangeSetsService } from '../../pr-impact/services/change-sets.service';
import { PrActionsService } from '../../pr-impact/services/pr-actions.service';
import { PrImpactService } from '../../pr-impact/services/pr-impact.service';
import { PrProposalsService } from '../../pr-impact/services/pr-proposals.service';
import { PrSettingsService } from '../../pr-impact/services/pr-settings.service';
import {
  CreateMaskDto,
  SNAPSHOT_BROWSERS,
  SNAPSHOT_FILTERS,
  SNAPSHOT_SORTS,
  SNAPSHOT_SOURCES,
} from '../../visual/dto/visual.dto';
import { VisualAnalysisService } from '../../visual/services/visual-analysis.service';
import { VisualService } from '../../visual/services/visual.service';
import { McpErrors } from '../mcp.errors';
import {
  d,
  defined,
  defineTool,
  idArg,
  invalid,
  type McpContext,
  need,
  pageArgs,
  pageOut,
  projectArg,
  type ToolDef,
  UUID_RE,
  uuidOf,
} from '../mcp.tool-kit';
import { McpLookupService } from './mcp-lookup.service';

const text = (max: number, commands: string, what = '') =>
  z.string().max(max).optional().describe(d(commands, what));

/** `scripts`, `healing`, `visual`, `pull_requests` and `explorations`. */
@Injectable()
export class McpInsightTools {
  constructor(
    private readonly scripts: ScriptsService,
    private readonly generation: ScriptGenerationService,
    private readonly scriptPulls: ScriptPrService,
    private readonly healing: HealingService,
    private readonly visual: VisualService,
    private readonly visualAi: VisualAnalysisService,
    private readonly prImpact: PrImpactService,
    private readonly proposals: PrProposalsService,
    private readonly prActions: PrActionsService,
    private readonly prSettings: PrSettingsService,
    private readonly changeSets: ChangeSetsService,
    private readonly explorer: ExplorerService,
    private readonly find: McpLookupService,
  ) {}

  tools(ctx: McpContext): ToolDef[] {
    return [
      this.scriptsTool(ctx),
      this.healingTool(ctx),
      this.visualTool(ctx),
      this.pullRequestsTool(ctx),
      this.explorationsTool(ctx),
    ];
  }

  private scriptsTool(ctx: McpContext) {
    const view = { feature: 'automation' } as const;
    const edit = { ...view, role: 'member' } as const;
    const one = async (
      a: { project: string; script?: string },
      command: string,
      needs: typeof view | typeof edit = edit,
    ) => {
      const { p, m } = await this.find.scope(ctx, a.project, needs);
      return { p, m, id: await this.scriptId(p.id, a.script, command) };
    };
    return defineTool(
      'scripts',
      {
        project: projectArg,
        script: text(
          300,
          'get|update|approve|open_pull_request|sync|run|delete',
          'Script id or file path',
        ),
        job: idArg('job', 'Id returned by generate'),
        tests: z
          .array(z.string().max(64))
          .min(1)
          .max(10)
          .optional()
          .describe(d('generate', 'Test case codes for one spec file')),
        path: text(
          200,
          'generate|update',
          'Spec file, e.g. "tests/login.spec.ts"',
        ),
        hints: text(
          8000,
          'generate',
          'Base URL, selectors, page objects or an example to follow',
        ),
        use_repo: z
          .boolean()
          .optional()
          .describe(
            d(
              'generate',
              'Follow the connected repository (default when connected)',
            ),
          ),
        content: text(100_000, 'update', 'The whole spec file'),
        files: z
          .array(
            z.object({
              path: z.string().max(200),
              content: z.string().max(100_000),
            }),
          )
          .max(8)
          .optional()
          .describe(
            d('update', 'Support files; replaces the list, whole contents'),
          ),
      },
      {
        list: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, view);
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
          const { p, id } = await one(a, 'get', view);
          const script = await this.scripts.get(p.id, id);
          return { data: script, detail: `${p.key}: ${script.path}` };
        },
        job: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, view);
          return {
            data: await this.generation.job(p.id, uuidOf(a.job, 'job', 'job')),
            detail: `${p.key}: script generation`,
          };
        },
        repository: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, edit);
          return {
            data: await this.generation.repository(p.id),
            detail: `${p.key}: connected repository`,
          };
        },
        generate: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, edit);
          const caseIds = await this.find.caseIds(
            p.id,
            need(a.tests, 'tests', 'generate'),
          );
          return {
            data: await this.generation.start(
              m,
              p.id,
              await this.find.dto(
                GenerateScriptDto,
                defined({
                  caseIds: [...new Set(caseIds)],
                  path: a.path,
                  hints: a.hints,
                  useRepo: a.use_repo,
                }),
              ),
            ),
            detail: `${p.key}: script generation started`,
          };
        },
        update: async (a) => {
          const { p, id } = await one(a, 'update');
          const patch = defined({
            content: a.content,
            path: a.path,
            files: a.files,
          });
          if (!Object.keys(patch).length)
            throw invalid('Nothing to change: give at least one field.');
          return {
            data: await this.scripts.update(
              p.id,
              id,
              await this.find.dto(UpdateScriptDto, patch),
            ),
            detail: `${p.key}: script updated`,
          };
        },
        approve: async (a) => {
          const { p, m, id } = await one(a, 'approve');
          return {
            data: await this.scripts.approve(m, p.id, id),
            detail: `${p.key}: script approved`,
          };
        },
        open_pull_request: async (a) => {
          const { p, id } = await one(a, 'open_pull_request');
          return {
            data: await this.scriptPulls.open(p.id, id),
            detail: `${p.key}: pull request of a script`,
          };
        },
        sync: async (a) => {
          const { p, id } = await one(a, 'sync');
          return {
            data: await this.scriptPulls.sync(p.id, id),
            detail: `${p.key}: script checked on GitHub`,
          };
        },
        run: async (a) => {
          const { p, m, id } = await one(a, 'run');
          return {
            data: await this.scriptPulls.run(p.id, id, m.userId),
            detail: `${p.key}: script started in CI`,
          };
        },
        delete: async (a) => {
          const { p, id } = await one(a, 'delete');
          await this.scripts.delete(p.id, id);
          return {
            data: { deleted: a.script },
            detail: `${p.key}: script ${a.script} deleted`,
          };
        },
      },
    );
  }

  private healingTool(ctx: McpContext) {
    const view = { feature: 'selfHealing' } as const;
    const edit = { ...view, role: 'member' } as const;
    const one = async (
      a: { project: string; heal_event?: string },
      command: string,
      needs: typeof view | typeof edit = edit,
    ) => {
      const { p, m } = await this.find.scope(ctx, a.project, needs);
      return { p, m, id: uuidOf(a.heal_event, 'heal_event', command) };
    };
    return defineTool(
      'healing',
      {
        project: projectArg,
        heal_event: idArg('get|analyze|approve|reject|verify', 'Heal event id'),
        status: z
          .array(z.enum(healStatus.enumValues))
          .optional()
          .describe(d('list')),
        candidate: idArg(
          'approve',
          'Id of the locator to use; the best one when left out',
        ),
        browser: text(50, 'verify', 'Playwright project to run it on'),
        mode: z
          .enum(['off', 'suggest', 'auto_apply'])
          .optional()
          .describe(d('update_policy')),
        min_confidence: z
          .number()
          .min(0.5)
          .max(1)
          .optional()
          .describe(d('update_policy', 'For auto_apply')),
        require_rerun: z.boolean().optional().describe(d('update_policy')),
        open_pull_request: z.boolean().optional().describe(d('update_policy')),
        auto_scan: z
          .boolean()
          .optional()
          .describe(d('update_policy', 'Scan when a CI run fails')),
      },
      {
        list: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, view);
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
          const { p, id } = await one(a, 'get', view);
          const h = await this.healing.get(p.id, id);
          return {
            data: { ...h, snapshot: h.snapshot?.slice(0, 4000) ?? null },
            detail: `${p.key}: heal ${id}`,
          };
        },
        policy: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, view);
          return {
            data: await this.healing.policy(p.id),
            detail: `${p.key}: healing policy`,
          };
        },
        update_policy: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, {
            ...view,
            role: 'admin',
          });
          const patch = defined({
            mode: a.mode,
            autoApplyMinConfidence: a.min_confidence,
            requireRerun: a.require_rerun,
            openPullRequest: a.open_pull_request,
            autoScan: a.auto_scan,
          });
          if (!Object.keys(patch).length)
            throw invalid('Nothing to change: give at least one field.');
          return {
            data: await this.healing.setPolicy(
              p.id,
              m.userId,
              await this.find.dto(UpdateHealingPolicyDto, patch),
            ),
            detail: `${p.key}: healing policy changed`,
          };
        },
        scan: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, edit);
          return {
            data: await this.healing.scan(m, p.id),
            detail: `${p.key}: CI failures scanned for broken locators`,
          };
        },
        analyze: async (a) => {
          const { p, m, id } = await one(a, 'analyze');
          return {
            data: await this.healing.analyze(m, p.id, id),
            detail: `${p.key}: heal ${id} analysed`,
          };
        },
        approve: async (a) => {
          const { p, m, id } = await one(a, 'approve');
          return {
            data: await this.healing.approve(
              p.id,
              id,
              m.userId,
              a.candidate && uuidOf(a.candidate, 'candidate', 'approve'),
            ),
            detail: `${p.key}: heal ${id} approved`,
          };
        },
        reject: async (a) => {
          const { p, m, id } = await one(a, 'reject');
          return {
            data: await this.healing.reject(p.id, id, m.userId),
            detail: `${p.key}: heal ${id} rejected`,
          };
        },
        verify: async (a) => {
          const { p, m, id } = await one(a, 'verify');
          const { browser } = await this.find.dto(
            VerifyHealDto,
            defined({ browser: a.browser }),
          );
          return {
            data: await this.healing.verify(p.id, id, m.userId, browser),
            detail: `${p.key}: heal ${id} verified in CI`,
          };
        },
      },
    );
  }

  private visualTool(ctx: McpContext) {
    const view = { feature: 'visualRegression' } as const;
    const edit = { ...view, role: 'member' } as const;
    const one = async (
      a: { project: string; snapshot?: string },
      command: string,
      needs: typeof view | typeof edit = edit,
    ) => {
      const { p, m } = await this.find.scope(ctx, a.project, needs);
      return { p, m, id: uuidOf(a.snapshot, 'snapshot', command) };
    };
    const percent = (min: number) =>
      z
        .number()
        .min(min)
        .max(100)
        .optional()
        .describe(d('ignore_area', 'Percent of the screenshot'));
    return defineTool(
      'visual',
      {
        project: projectArg,
        snapshot: idArg(
          'get|approve|reject|analyze|ignore_area|delete_ignored_area',
          'Snapshot id',
        ),
        filter: z.enum(SNAPSHOT_FILTERS).optional().describe(d('list')),
        query: text(200, 'list', 'Name, test title or "#run"'),
        source: z.enum(SNAPSHOT_SOURCES).optional().describe(d('list')),
        run: text(64, 'list', 'Run number or id'),
        browser: z.enum(SNAPSHOT_BROWSERS).optional().describe(d('list')),
        sort: z.enum(SNAPSHOT_SORTS).optional().describe(d('list')),
        x: percent(0),
        y: percent(0),
        w: percent(0.1),
        h: percent(0.1),
        reason: text(200, 'ignore_area'),
        area: idArg('delete_ignored_area', 'Id of the ignored area'),
        ...pageArgs,
      },
      {
        list: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, view);
          const res = await this.visual.list(p.id, {
            filter: a.filter,
            q: a.query?.trim() || undefined,
            source: a.source,
            runId: a.run ? (await this.find.run(p.id, a.run)).id : undefined,
            browser: a.browser,
            sort: a.sort,
            page: a.page,
            pageSize: a.per_page ?? 20,
          });
          return {
            data: pageOut(res.data, res.meta),
            detail: `${p.key}: ${res.data.length} visual checks`,
          };
        },
        get: async (a) => {
          const { p, id } = await one(a, 'get', view);
          const snap = await this.visual.get(p.id, id);
          return { data: snap, detail: `${p.key}: ${snap.name}` };
        },
        approve: async (a) => {
          const { p, m, id } = await one(a, 'approve');
          return {
            data: await this.visual.approve(m, p.id, id),
            detail: `${p.key}: screenshot approved`,
          };
        },
        reject: async (a) => {
          const { p, m, id } = await one(a, 'reject');
          return {
            data: await this.visual.reject(m, p.id, id),
            detail: `${p.key}: screenshot rejected`,
          };
        },
        analyze: async (a) => {
          const { p, m, id } = await one(a, 'analyze');
          return {
            data: await this.visualAi.analyze(m, p.id, id),
            detail: `${p.key}: screenshot analysed`,
          };
        },
        ignore_area: async (a) => {
          const { p, m, id } = await one(a, 'ignore_area');
          return {
            data: await this.visual.addMask(
              m,
              p.id,
              id,
              await this.find.dto(
                CreateMaskDto,
                defined({
                  x: need(a.x, 'x', 'ignore_area'),
                  y: need(a.y, 'y', 'ignore_area'),
                  w: need(a.w, 'w', 'ignore_area'),
                  h: need(a.h, 'h', 'ignore_area'),
                  reason: a.reason,
                }),
              ),
            ),
            detail: `${p.key}: area ignored`,
          };
        },
        delete_ignored_area: async (a) => {
          const { p, id } = await one(a, 'delete_ignored_area');
          return {
            data: await this.visual.deleteMask(
              p.id,
              id,
              uuidOf(a.area, 'area', 'delete_ignored_area'),
            ),
            detail: `${p.key}: area no longer ignored`,
          };
        },
      },
    );
  }

  private pullRequestsTool(ctx: McpContext) {
    const view = { feature: 'prImpact' } as const;
    const edit = { ...view, role: 'member' } as const;
    const one = async (
      a: { project: string; pull_request?: string },
      command: string,
      needs: typeof view | typeof edit = edit,
    ) => {
      const { p, m } = await this.find.scope(ctx, a.project, needs);
      const id = await this.pullRequestId(
        p.id,
        need(a.pull_request, 'pull_request', command),
      );
      return { p, m, id };
    };
    return defineTool(
      'pull_requests',
      {
        project: projectArg,
        pull_request: text(
          64,
          'get|analyze|accept_tests|reject_tests|run_tests|comment|set_status|group|ungroup',
          'Pull request number or id',
        ),
        open_only: z.boolean().optional().describe(d('list', 'Default true')),
        proposed: z
          .array(z.string().max(64))
          .min(1)
          .max(100)
          .optional()
          .describe(
            d(
              'accept_tests|reject_tests',
              'Ids of proposed tests; accept_tests without it accepts all that are undecided',
            ),
          ),
        with_pull_request: text(
          64,
          'group',
          'The other pull request, of another repository: id or number',
        ),
        block_merge: z
          .boolean()
          .optional()
          .describe(
            d(
              'update_settings',
              'true: "veriqa/impact" stays pending while something is undecided',
            ),
          ),
      },
      {
        list: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, view);
          const res = await this.prImpact.list(p.id, a.open_only ?? true);
          return { data: res, detail: `${p.key}: ${res.items.length} PRs` };
        },
        get: async (a) => {
          const { p, id } = await one(a, 'get', view);
          const pr = await this.prImpact.get(p.id, id);
          return { data: pr, detail: `${p.key} PR #${pr.number}` };
        },
        settings: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, view);
          return {
            data: await this.prSettings.get(p.id),
            detail: `${p.key}: PR Impact settings`,
          };
        },
        update_settings: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, {
            ...view,
            role: 'admin',
          });
          return {
            data: await this.prSettings.update(
              p.id,
              m.userId,
              await this.find.dto(UpdatePrSettingsDto, {
                blockMerge: need(
                  a.block_merge,
                  'block_merge',
                  'update_settings',
                ),
              }),
            ),
            detail: `${p.key}: PR Impact settings changed`,
          };
        },
        sync: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, edit);
          return {
            data: await this.prImpact.sync(p.id),
            detail: `${p.key}: pull requests fetched`,
          };
        },
        analyze: async (a) => {
          const { p, m, id } = await one(a, 'analyze');
          return {
            data: await this.prImpact.analyzeInBackground(m, p.id, id),
            detail: `${p.key}: PR analysis started`,
          };
        },
        accept_tests: async (a) => {
          const { p, m, id } = await one(a, 'accept_tests');
          if (!a.proposed) await this.proposals.acceptAll(m, p.id, id);
          else
            for (const x of a.proposed)
              await this.proposals.accept(
                m,
                p.id,
                id,
                uuidOf(x, 'proposed', 'accept_tests'),
              );
          return {
            data: await this.prImpact.get(p.id, id),
            detail: `${p.key}: ${a.proposed?.length ?? 'all'} proposed tests accepted`,
          };
        },
        reject_tests: async (a) => {
          const { p, id } = await one(a, 'reject_tests');
          const proposed = need(a.proposed, 'proposed', 'reject_tests');
          for (const x of proposed)
            await this.proposals.reject(
              p.id,
              id,
              uuidOf(x, 'proposed', 'reject_tests'),
            );
          return {
            data: await this.prImpact.get(p.id, id),
            detail: `${p.key}: ${proposed.length} proposed tests rejected`,
          };
        },
        run_tests: async (a) => {
          const { p, m, id } = await one(a, 'run_tests');
          return {
            data: await this.prActions.run(p.id, id, m.userId),
            detail: `${p.key}: affected tests started in CI`,
          };
        },
        comment: async (a) => {
          const { p, id } = await one(a, 'comment');
          return {
            data: await this.prActions.comment(p.id, id),
            detail: `${p.key}: analysis written on the pull request`,
          };
        },
        set_status: async (a) => {
          const { p, id } = await one(a, 'set_status');
          return {
            data: await this.prActions.status(p.id, id),
            detail: `${p.key}: commit status written`,
          };
        },
        group: async (a) => {
          const { p, id } = await one(a, 'group');
          await this.changeSets.join(
            p.id,
            id,
            await this.pullRequestId(
              p.id,
              need(a.with_pull_request, 'with_pull_request', 'group'),
            ),
          );
          return {
            data: await this.prImpact.get(p.id, id),
            detail: `${p.key}: pull requests grouped`,
          };
        },
        ungroup: async (a) => {
          const { p, id } = await one(a, 'ungroup');
          await this.changeSets.leave(p.id, id);
          return {
            data: await this.prImpact.get(p.id, id),
            detail: `${p.key}: pull request taken out of its group`,
          };
        },
      },
    );
  }

  private explorationsTool(ctx: McpContext) {
    const view = { feature: 'aiExplorer' } as const;
    const edit = { ...view, role: 'member' } as const;
    const one = async (
      a: { project: string; exploration?: string },
      command: string,
      needs: typeof view | typeof edit = edit,
    ) => {
      const { p, m } = await this.find.scope(ctx, a.project, needs);
      return { p, m, id: uuidOf(a.exploration, 'exploration', command) };
    };
    const finding = (a: { finding?: string }, command: string) =>
      uuidOf(a.finding, 'finding', command);
    return defineTool(
      'explorations',
      {
        project: projectArg,
        exploration: idArg(
          'get|stop|delete|report_bug|dismiss|restore|accept_test',
          'Explorer run id',
        ),
        finding: idArg('report_bug|dismiss|restore', 'Id of the finding'),
        proposed_test: idArg('accept_test', 'Id of the drafted test case'),
        url: text(500, 'start', 'Website to explore, http(s)://…'),
        goal: text(1000, 'start', 'What to look at'),
        max_steps: z
          .number()
          .int()
          .min(3)
          .max(40)
          .optional()
          .describe(d('start')),
        minutes: z
          .number()
          .int()
          .min(1)
          .max(15)
          .optional()
          .describe(d('start')),
        blocked_words: z
          .array(z.string().max(60))
          .max(20)
          .optional()
          .describe(d('start', 'Never press controls with these words')),
        ...pageArgs,
      },
      {
        list: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, view);
          const { items: list } = await this.explorer.list(
            p.id,
            a.page,
            a.per_page,
          );
          return {
            data: list,
            detail: `${p.key}: ${list.length} explorations`,
          };
        },
        get: async (a) => {
          const { p, id } = await one(a, 'get', view);
          const session = await this.explorer.get(p.id, id);
          return { data: session, detail: `${p.key}: exploration ${id}` };
        },
        start: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, edit);
          return {
            data: await this.explorer.start(
              m,
              p.id,
              await this.find.dto(
                CreateExplorationDto,
                defined({
                  url: need(a.url, 'url', 'start'),
                  goal: a.goal,
                  maxSteps: a.max_steps,
                  minutes: a.minutes,
                  blockedWords: a.blocked_words,
                }),
              ),
            ),
            detail: `${p.key}: exploration started`,
          };
        },
        stop: async (a) => {
          const { p, id } = await one(a, 'stop');
          return {
            data: await this.explorer.stop(p.id, id),
            detail: `${p.key}: exploration stopped`,
          };
        },
        delete: async (a) => {
          const { p, m, id } = await one(a, 'delete');
          await this.explorer.delete(m, p.id, id);
          return {
            data: { deleted: id },
            detail: `${p.key}: exploration deleted`,
          };
        },
        report_bug: async (a) => {
          const { p, m, id } = await one(a, 'report_bug');
          return {
            data: await this.explorer.reportBug(
              m,
              p.id,
              id,
              finding(a, 'report_bug'),
            ),
            detail: `${p.key}: finding reported as a bug`,
          };
        },
        dismiss: async (a) => {
          const { p, id } = await one(a, 'dismiss');
          return {
            data: await this.explorer.dismiss(
              p.id,
              id,
              finding(a, 'dismiss'),
              true,
            ),
            detail: `${p.key}: finding dismissed`,
          };
        },
        restore: async (a) => {
          const { p, id } = await one(a, 'restore');
          return {
            data: await this.explorer.dismiss(
              p.id,
              id,
              finding(a, 'restore'),
              false,
            ),
            detail: `${p.key}: finding restored`,
          };
        },
        accept_test: async (a) => {
          const { p, m, id } = await one(a, 'accept_test');
          return {
            data: await this.explorer.addCase(
              m,
              p.id,
              id,
              uuidOf(a.proposed_test, 'proposed_test', 'accept_test'),
            ),
            detail: `${p.key}: drafted test case added`,
          };
        },
      },
    );
  }

  private async scriptId(
    projectId: string,
    script: string | undefined,
    command: string,
  ) {
    const ref = need(script, 'script', command).trim();
    if (UUID_RE.test(ref)) return ref;
    const found = (await this.scripts.list(projectId)).find(
      (s) => s.path === ref,
    );
    if (!found) throw McpErrors.notFound('script', ref);
    return found.id;
  }

  private async pullRequestId(projectId: string, given: string) {
    const ref = given.trim().replace(/^#/, '');
    if (UUID_RE.test(ref)) return ref;
    const res = await this.prImpact.list(projectId, false);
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
    return hits[0].id;
  }
}
