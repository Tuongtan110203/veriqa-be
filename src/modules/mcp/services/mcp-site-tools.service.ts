import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  CreateDependencyDto,
  CreateProjectServiceDto,
  UpdateProjectServiceDto,
} from '../../pr-impact/dto/project-service.dto';
import { DEPENDENCY_KINDS } from '../../pr-impact/service-graph';
import { ProjectServicesService } from '../../pr-impact/services/project-services.service';
import {
  CreateTargetDto,
  ScheduleDto,
  UpdateTargetDto,
} from '../../visual/dto/site.dto';
import { VisualCheckService } from '../../visual/services/visual-check.service';
import { VisualScheduleService } from '../../visual/services/visual-schedule.service';
import { VisualSiteService } from '../../visual/services/visual-site.service';
import { McpErrors } from '../mcp.errors';
import {
  d,
  defined,
  defineTool,
  idArg,
  invalid,
  type McpContext,
  need,
  projectArg,
  type ToolDef,
  UUID_RE,
  uuidOf,
} from '../mcp.tool-kit';
import { McpLookupService } from './mcp-lookup.service';

/** `visual_site` (the monitored website) and `repositories` (what PR Impact reads). */
@Injectable()
export class McpSiteTools {
  constructor(
    private readonly site: VisualSiteService,
    private readonly checks: VisualCheckService,
    private readonly timer: VisualScheduleService,
    private readonly services: ProjectServicesService,
    private readonly find: McpLookupService,
  ) {}

  tools(ctx: McpContext): ToolDef[] {
    return [this.siteTool(ctx), this.repositoriesTool(ctx)];
  }

  private siteTool(ctx: McpContext) {
    const view = { feature: 'visualRegression' } as const;
    const edit = { ...view, role: 'member' } as const;
    const input = (a: {
      name?: string;
      url?: string;
      width?: number;
      full_page?: boolean;
      signed_in?: boolean;
      wait_ms?: number;
    }) =>
      defined({
        name: a.name,
        url: a.url,
        width: a.width,
        fullPage: a.full_page,
        signedIn: a.signed_in,
        waitMs: a.wait_ms,
      });
    return defineTool(
      'visual_site',
      {
        project: projectArg,
        page_id: idArg('update_page|delete_page', 'Id of the watched page'),
        check: idArg('checks|approve_new', 'Id of a check'),
        name: z
          .string()
          .max(100)
          .optional()
          .describe(d('add_page|update_page')),
        url: z
          .string()
          .max(2000)
          .optional()
          .describe(d('add_page|update_page')),
        width: z
          .number()
          .int()
          .min(320)
          .max(3840)
          .optional()
          .describe(d('add_page|update_page', 'Screen width in pixels')),
        full_page: z.boolean().optional().describe(d('add_page|update_page')),
        signed_in: z
          .boolean()
          .optional()
          .describe(
            d('add_page|update_page', 'Capture it with the saved test account'),
          ),
        wait_ms: z
          .number()
          .int()
          .min(0)
          .max(15_000)
          .optional()
          .describe(d('add_page|update_page', 'Extra wait before the picture')),
        every: z
          .enum(['off', 'hourly', 'daily', 'weekly'])
          .optional()
          .describe(d('schedule')),
      },
      {
        get: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, view);
          return {
            data: await this.site.get(p.id),
            detail: `${p.key}: watched pages`,
          };
        },
        add_page: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, edit);
          need(a.name, 'name', 'add_page');
          need(a.url, 'url', 'add_page');
          return {
            data: await this.site.addTarget(
              p.id,
              await this.find.dto(CreateTargetDto, input(a)),
            ),
            detail: `${p.key}: page ${a.name} watched`,
          };
        },
        update_page: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, edit);
          const patch = input(a);
          if (!Object.keys(patch).length)
            throw invalid('Nothing to change: give at least one field.');
          return {
            data: await this.site.updateTarget(
              p.id,
              uuidOf(a.page_id, 'page_id', 'update_page'),
              await this.find.dto(UpdateTargetDto, patch),
            ),
            detail: `${p.key}: watched page updated`,
          };
        },
        delete_page: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, edit);
          const id = uuidOf(a.page_id, 'page_id', 'delete_page');
          await this.site.deleteTarget(p.id, id);
          return {
            data: { deleted: id },
            detail: `${p.key}: page no longer watched`,
          };
        },
        schedule: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, edit);
          const { every } = await this.find.dto(ScheduleDto, {
            every: need(a.every, 'every', 'schedule'),
          });
          await this.timer.set(p.id, m.userId, every);
          return {
            data: await this.site.get(p.id),
            detail: `${p.key}: website checked ${every}`,
          };
        },
        checks: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, view);
          return {
            data: a.check
              ? await this.checks.get(p.id, uuidOf(a.check, 'check', 'checks'))
              : await this.checks.list(p.id),
            detail: `${p.key}: website checks`,
          };
        },
        check: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, edit);
          return {
            data: await this.checks.start(m, p.id),
            detail: `${p.key}: website check started`,
          };
        },
        approve_new: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, edit);
          return {
            data: await this.checks.approveNew(
              m,
              p.id,
              uuidOf(a.check, 'check', 'approve_new'),
            ),
            detail: `${p.key}: new pages approved`,
          };
        },
      },
    );
  }

  private repositoriesTool(ctx: McpContext) {
    const view = { feature: 'prImpact' } as const;
    const edit = { ...view, role: 'admin' } as const;
    const text = (max: number, commands: string, what = '') =>
      z.string().max(max).optional().describe(d(commands, what));
    const input = (a: {
      name?: string;
      description?: string;
      default_branch?: string;
      folder?: string;
      contract_paths?: string[];
    }) =>
      defined({
        name: a.name,
        description: a.description,
        defaultBranch: a.default_branch,
        pathPrefix: a.folder,
        contractPaths: a.contract_paths,
      });
    return defineTool(
      'repositories',
      {
        project: projectArg,
        repository: text(
          64,
          'update|delete|add_dependency',
          'Name in Veriqa or id. add_dependency: the one that depends on the other',
        ),
        depends_on: text(64, 'add_dependency', 'Name or id'),
        kind: z.enum(DEPENDENCY_KINDS).optional().describe(d('add_dependency')),
        note: text(300, 'add_dependency'),
        dependency: idArg('delete_dependency', 'Id of the dependency'),
        name: text(50, 'create|update', 'Lower-case letters, digits, . _ -'),
        description: text(300, 'create|update'),
        github: text(201, 'create', 'GitHub repository as "owner/name"'),
        default_branch: text(100, 'create|update'),
        folder: text(200, 'create|update', 'Monorepo: its folder'),
        contract_paths: z
          .array(z.string().max(200))
          .max(30)
          .optional()
          .describe(
            d('create|update', 'Globs of what other repositories rely on'),
          ),
      },
      {
        list: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, view);
          return {
            data: await this.services.graph(p.id),
            detail: `${p.key}: repositories`,
          };
        },
        suggestions: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, edit);
          return {
            data: await this.services.suggestions(p.id),
            detail: `${p.key}: suggested dependencies`,
          };
        },
        create: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, edit);
          need(a.name, 'name', 'create');
          const [repoOwner, repoName, ...more] = need(
            a.github,
            'github',
            'create',
          )
            .trim()
            .split('/');
          if (!repoName || more.length)
            throw invalid('`github` is "owner/name".');
          return {
            data: await this.services.create(
              m,
              p.id,
              await this.find.dto(CreateProjectServiceDto, {
                ...input(a),
                repoOwner,
                repoName,
              }),
            ),
            detail: `${p.key}: repository ${a.name} added`,
          };
        },
        update: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, edit);
          const id = await this.repository(p.id, a.repository, 'update');
          const patch = input(a);
          if (!Object.keys(patch).length)
            throw invalid('Nothing to change: give at least one field.');
          return {
            data: await this.services.update(
              p.id,
              id,
              await this.find.dto(UpdateProjectServiceDto, patch),
            ),
            detail: `${p.key}: repository updated`,
          };
        },
        delete: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, edit);
          await this.services.remove(
            p.id,
            await this.repository(p.id, a.repository, 'delete'),
          );
          return {
            data: { deleted: a.repository },
            detail: `${p.key}: repository ${a.repository} removed`,
          };
        },
        add_dependency: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, edit);
          return {
            data: await this.services.addDependency(
              m,
              p.id,
              await this.find.dto(
                CreateDependencyDto,
                defined({
                  fromServiceId: await this.repository(
                    p.id,
                    a.repository,
                    'add_dependency',
                  ),
                  toServiceId: await this.repository(
                    p.id,
                    a.depends_on,
                    'add_dependency',
                    'depends_on',
                  ),
                  kind: a.kind,
                  note: a.note,
                }),
              ),
            ),
            detail: `${p.key}: ${a.repository} depends on ${a.depends_on}`,
          };
        },
        delete_dependency: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, edit);
          const id = uuidOf(a.dependency, 'dependency', 'delete_dependency');
          await this.services.removeDependency(p.id, id);
          return {
            data: { deleted: id },
            detail: `${p.key}: dependency removed`,
          };
        },
      },
    );
  }

  private async repository(
    projectId: string,
    ref: string | undefined,
    command: string,
    arg = 'repository',
  ) {
    const wanted = need(ref, arg, command).trim().toLowerCase();
    if (UUID_RE.test(wanted)) return wanted;
    const { services } = await this.services.graph(projectId);
    const found = services.find((s) => s.name === wanted);
    if (!found) throw McpErrors.notFound('repository', wanted);
    return found.id;
  }
}
