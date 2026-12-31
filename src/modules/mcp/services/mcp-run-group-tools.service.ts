import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { runKind } from '../../../db/schema';
import {
  CreateRunGroupDto,
  MAX_GROUP_SUITES,
  RunGroupsFromSuitesDto,
  UpdateRunGroupDto,
} from '../../executions/dto/run-groups.dto';
import { RunGroupsService } from '../../executions/services/run-groups.service';
import { SuitesService } from '../../test-management/services/suites.service';
import {
  d,
  defined,
  defineTool,
  invalid,
  type McpContext,
  need,
  pathsOf,
  projectArg,
  type ToolDef,
} from '../mcp.tool-kit';
import { McpLookupService } from './mcp-lookup.service';

/** `run_groups`: the groups and subgroups of Test Executions. */
@Injectable()
export class McpRunGroupTools {
  constructor(
    private readonly groups: RunGroupsService,
    private readonly suites: SuitesService,
    private readonly find: McpLookupService,
  ) {}

  tools(ctx: McpContext): ToolDef[] {
    return [
      defineTool(
        'run_groups',
        {
          project: projectArg,
          group: z
            .string()
            .max(500)
            .optional()
            .describe(
              d('update|delete', 'Group name, path ("client/auth") or id'),
            ),
          kind: z
            .enum(runKind.enumValues)
            .optional()
            .describe(
              d(
                'list|create|update|delete|create_from_suites',
                'Manual runs and CI runs (automated) have groups of their own. create: manual unless given, a subgroup is of the kind of its parent',
              ),
            ),
          name: z.string().max(120).optional().describe(d('create|update')),
          parent: z
            .string()
            .max(500)
            .optional()
            .describe(
              d(
                'create|update',
                'Parent group: name, path or id; "none" = top level. Give it to make a subgroup',
              ),
            ),
          position: z.number().int().min(0).optional().describe(d('update')),
          suites: z
            .array(z.string().max(500))
            .min(1)
            .max(200)
            .optional()
            .describe(
              d(
                'create_from_suites',
                'Folders and suites (name, path or id) that get a group, with the folders below them. Leave out for every folder of the project',
              ),
            ),
          include: z
            .enum(['folders', 'all', 'only'])
            .optional()
            .describe(
              d(
                'create_from_suites',
                'What below them gets a group too: folders (default), all = suites as well, only = nothing below',
              ),
            ),
          sort_runs: z
            .boolean()
            .optional()
            .describe(
              d(
                'create_from_suites',
                'Also move the finished CI runs that are in no group to where their tests belong',
              ),
            ),
        },
        {
          list: async (a) => {
            const { p } = await this.find.scope(ctx, a.project);
            const list = await this.groups.list(p.id, a.kind);
            const paths = pathsOf(list);
            return {
              data: list.map((g) => ({
                id: g.id,
                path: paths.get(g.id),
                kind: g.kind,
                runs: g.runCount,
                from_suite: g.suiteId,
              })),
              detail: `${p.key}: ${list.length} run groups`,
            };
          },
          create: async (a) => {
            const { p } = await this.find.scope(ctx, a.project, {
              role: 'member',
            });
            const created = await this.groups.create(
              p.id,
              await this.find.dto(
                CreateRunGroupDto,
                defined({
                  name: need(a.name, 'name', 'create'),
                  kind: a.kind,
                  parentId:
                    a.parent === undefined
                      ? undefined
                      : await this.find.runGroupId(p.id, a.parent, a.kind),
                }),
              ),
            );
            return {
              data: { id: created.id, name: created.name, kind: created.kind },
              detail: `${p.key}: run group ${created.name} created`,
            };
          },
          update: async (a) => {
            const { p } = await this.find.scope(ctx, a.project, {
              role: 'member',
            });
            const id = await this.group(p.id, a, 'update');
            const patch = defined({
              name: a.name,
              position: a.position,
              parentId:
                a.parent === undefined
                  ? undefined
                  : await this.find.runGroupId(p.id, a.parent, a.kind),
            });
            if (!Object.keys(patch).length)
              throw invalid('Nothing to change: give at least one field.');
            const updated = await this.groups.update(
              p.id,
              id,
              await this.find.dto(UpdateRunGroupDto, patch),
            );
            return {
              data: { id, name: updated.name, kind: updated.kind },
              detail: `${p.key}: run group ${updated.name} updated`,
            };
          },
          delete: async (a) => {
            const { p } = await this.find.scope(ctx, a.project, {
              role: 'member',
            });
            await this.groups.remove(p.id, await this.group(p.id, a, 'delete'));
            return {
              data: { deleted: a.group },
              detail: `${p.key}: run group ${a.group} deleted`,
            };
          },
          create_from_suites: async (a) => {
            const { p } = await this.find.scope(ctx, a.project, {
              role: 'member',
            });
            const all = await this.suites.list(p.id);
            const include = a.include ?? 'folders';
            const wanted = (s: (typeof all)[number]) =>
              include === 'all' ||
              (include === 'folders' && s.kind === 'folder');
            const chosen = new Set(
              a.suites ? await this.find.suiteIds(p.id, a.suites) : [],
            );
            if (a.suites) {
              const named = new Set(chosen);
              const parents = new Map(all.map((s) => [s.id, s.parentId]));
              const inside = (id: string | null | undefined): boolean =>
                !!id && (named.has(id) || inside(parents.get(id)));
              for (const s of all)
                if (wanted(s) && inside(s.parentId)) chosen.add(s.id);
            } else {
              if (include === 'only')
                throw invalid('include "only" needs `suites`.');
              for (const s of all) if (wanted(s)) chosen.add(s.id);
            }
            if (!chosen.size)
              throw invalid('This project has no folders: name `suites`.');
            if (chosen.size > MAX_GROUP_SUITES)
              throw invalid(`At most ${MAX_GROUP_SUITES} groups at once.`);
            const out = await this.groups.fromSuites(
              p.id,
              await this.find.dto(RunGroupsFromSuitesDto, {
                kind: need(a.kind, 'kind', 'create_from_suites'),
                suiteIds: [...chosen],
                sortRuns: a.sort_runs ?? false,
              }),
            );
            return {
              data: {
                created: out.created,
                already_there: out.existing,
                runs_sorted: out.sortedRuns,
              },
              detail: `${p.key}: ${out.created} run groups created from suites`,
            };
          },
        },
      ),
    ];
  }

  private async group(
    projectId: string,
    a: { group?: string; kind?: 'manual' | 'automated' },
    command: string,
  ): Promise<string> {
    const id = await this.find.runGroupId(
      projectId,
      need(a.group, 'group', command),
      a.kind,
    );
    if (!id) throw invalid('`group` must name a run group.');
    return id;
  }
}
