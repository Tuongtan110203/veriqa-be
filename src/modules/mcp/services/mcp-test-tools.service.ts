import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  caseFormat,
  caseStatus,
  environment,
  priority,
  testResult,
  testType,
} from '../../../db/schema';
import { CiConnectionsService } from '../../executions/services/ci-connections.service';
import { CreateProjectDto } from '../../projects/dto/projects.dto';
import { ProjectsService } from '../../projects/services/projects.service';
import {
  CreateSuiteDto,
  SUITE_KINDS,
  UpdateSuiteDto,
} from '../../test-management/dto/suites.dto';
import {
  BulkPatchDto,
  CreateTagDto,
  CreateTestCaseDto,
  ImportTestCasesDto,
  type ListTestCasesQuery,
  UpdateTagDto,
  UpdateTestCaseDto,
} from '../../test-management/dto/test-cases.dto';
import {
  CASE_GROUPS,
  CASE_SORTS,
} from '../../test-management/repositories/test-cases.repository';
import { ImportTestomatDto } from '../../test-management/dto/testomat.dto';
import { UpdateProjectDto } from '../../projects/dto/projects.dto';
import { UpdateCustomStatusesDto } from '../../projects/dto/project-settings.dto';
import { ProjectSettingsService } from '../../projects/services/project-settings.service';
import { ResultsService } from '../../executions/services/results.service';
import { TestomatImportService } from '../../test-management/services/testomat-import.service';
import { SuitesService } from '../../test-management/services/suites.service';
import { TestCasesService } from '../../test-management/services/test-cases.service';
import {
  countArgs,
  d,
  defined,
  defineTool,
  groupCounts,
  invalid,
  type McpContext,
  need,
  pageArgs,
  pageOut,
  projectArg,
  type ToolDef,
  pathsOf,
} from '../mcp.tool-kit';
import { MCP_HELP } from '../mcp.help';
import { McpLookupService } from './mcp-lookup.service';

const step = z.object({
  action: z.string().max(2000),
  data: z.string().max(2000).optional(),
  expected: z.string().max(2000).optional(),
});

const caseFields = {
  title: z.string().max(300).optional(),
  suite: z.string().max(500).optional(),
  module: z.string().max(80).optional(),
  priority: z.enum(priority.enumValues).optional(),
  type: z.enum(testType.enumValues).optional(),
  status: z.enum(caseStatus.enumValues).optional(),
  format: z.enum(caseFormat.enumValues).optional(),
  preconditions: z.string().max(5000).optional(),
  body: z.string().max(50_000).optional(),
  steps: z.array(step).max(100).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
  automated: z.boolean().optional(),
};

type CaseRow = Awaited<ReturnType<TestCasesService['list']>>['data'][number];
const caseSummary = (c: CaseRow) => ({
  code: c.code,
  title: c.title,
  suite: c.suite?.name ?? null,
  module: c.module,
  priority: c.priority,
  type: c.type,
  status: c.status,
  automated: c.automated,
  last_result: c.lastResult,
  last_run_at: c.lastRunAt,
  tags: c.tags,
  owner: c.owner?.name ?? null,
  steps: c.stepCount,
});

/** `help`, `projects`, `suites`, `tests` and `tags`. */
@Injectable()
export class McpTestTools {
  constructor(
    private readonly projects: ProjectsService,
    private readonly suites: SuitesService,
    private readonly cases: TestCasesService,
    private readonly ci: CiConnectionsService,
    private readonly settings: ProjectSettingsService,
    private readonly results: ResultsService,
    private readonly testomat: TestomatImportService,
    private readonly find: McpLookupService,
  ) {}

  tools(ctx: McpContext): ToolDef[] {
    return [
      this.help(),
      this.projectsTool(ctx),
      this.suitesTool(ctx),
      this.testsTool(ctx),
      this.tagsTool(ctx),
    ];
  }

  private help() {
    return defineTool(
      'help',
      {
        topic: z
          .enum(['all', 'ids', 'tests', 'runs', 'bugs', 'workflows'])
          .optional()
          .describe('Part of the guide to show (default all).'),
      },
      {
        read: (a) => {
          const topic = a.topic ?? 'all';
          return Promise.resolve({
            data: topic === 'all' ? MCP_HELP : { [topic]: MCP_HELP[topic] },
            detail: `help ${topic}`,
          });
        },
      },
    );
  }

  private projectsTool(ctx: McpContext) {
    return defineTool(
      'projects',
      {
        project: projectArg
          .optional()
          .describe(
            d(
              'info|statuses|update|archive|restore|star|update_statuses',
              'Project key or id',
            ),
          ),
        archived: z
          .boolean()
          .optional()
          .describe(d('list', 'true: the archived ones')),
        app_url: z.string().max(500).optional().describe(d('update')),
        stack: z
          .array(z.string().max(30))
          .max(15)
          .optional()
          .describe(d('update')),
        color: z.string().max(7).optional().describe(d('update', 'Hex colour')),
        owner: z
          .string()
          .max(254)
          .optional()
          .describe(d('update', 'Email or "me"')),
        starred: z
          .boolean()
          .optional()
          .describe(d('star', 'false takes the star off')),
        passed: z
          .array(z.string().max(60))
          .max(20)
          .optional()
          .describe(d('update_statuses', 'Names that count as passed')),
        failed: z
          .array(z.string().max(60))
          .max(20)
          .optional()
          .describe(d('update_statuses')),
        skipped: z
          .array(z.string().max(60))
          .max(20)
          .optional()
          .describe(d('update_statuses')),
        key: z
          .string()
          .max(10)
          .optional()
          .describe(
            d(
              'create|update',
              '2-10 letters/digits starting with a letter, e.g. "PAY"',
            ),
          ),
        name: z.string().max(80).optional().describe(d('create|update')),
        description: z
          .string()
          .max(500)
          .optional()
          .describe(d('create|update')),
        default_environment: z
          .enum(environment.enumValues)
          .optional()
          .describe(d('create|update')),
      },
      {
        list: async (a) => {
          const list = await this.find.visibleProjects(ctx, a.archived);
          return {
            data: list
              .filter((p) => p.myRole !== 'none')
              .map((p) => ({
                key: p.key,
                id: p.id,
                name: p.name,
                description: p.description,
                my_role: p.myRole,
                test_cases: p.testCaseCount,
                automated: p.automatedCount,
                pass_rate: p.passRate,
              })),
            detail: `${list.length} projects`,
          };
        },
        info: async (a) => {
          const p = await this.find.project(
            ctx,
            need(a.project, 'project', 'info'),
          );
          const [stats, suites, tags, members, ci] = await Promise.all([
            this.cases.stats(p.id),
            this.suites.list(p.id),
            this.cases.tagList(p.id),
            this.find.members(ctx),
            this.ci.get(p.id),
          ]);
          return {
            data: {
              key: p.key,
              id: p.id,
              name: p.name,
              description: p.description,
              app_url: p.appUrl,
              stack: p.stack,
              my_role: p.myRole,
              default_environment: p.defaultEnvironment,
              environments: environment.enumValues,
              test_cases: stats,
              pass_rate: p.passRate,
              last_run: p.lastRun,
              suites: suites.map((s) => ({
                name: s.name,
                kind: s.kind,
                cases: s.caseCount,
              })),
              tags: tags.map((t) => ({ name: t.name, cases: t.caseCount })),
              members: members.map((m) => ({
                name: m.name,
                email: m.email,
                role: m.role,
              })),
              ci: ci
                ? {
                    repository: `${ci.repoOwner}/${ci.repoName}`,
                    workflow: ci.workflowId,
                    default_branch: ci.defaultBranch,
                  }
                : null,
            },
            detail: p.key,
          };
        },
        statuses: async (a) => {
          const { p } = await this.find.scope(
            ctx,
            need(a.project, 'project', 'statuses'),
          );
          return {
            data: await this.settings.getCustomStatuses(p.id),
            detail: `${p.key}: result statuses`,
          };
        },
        update_statuses: async (a) => {
          const { p } = await this.find.scope(
            ctx,
            need(a.project, 'project', 'update_statuses'),
            { role: 'member' },
          );
          const now = await this.settings.getCustomStatuses(p.id);
          return {
            data: await this.settings.setCustomStatuses(
              p.id,
              await this.find.dto(UpdateCustomStatusesDto, {
                passed: a.passed ?? now.passed,
                failed: a.failed ?? now.failed,
                skipped: a.skipped ?? now.skipped,
              }),
            ),
            detail: `${p.key}: result statuses changed`,
          };
        },
        update: async (a) => {
          const { p, m } = await this.find.scope(
            ctx,
            need(a.project, 'project', 'update'),
            { role: 'admin' },
          );
          const patch = defined({
            key: a.key,
            name: a.name,
            description: a.description,
            defaultEnvironment: a.default_environment,
            appUrl: a.app_url,
            stack: a.stack,
            color: a.color,
            ownerId:
              a.owner === undefined
                ? undefined
                : await this.find.member(ctx, a.owner),
          });
          if (!Object.keys(patch).length)
            throw invalid('Nothing to change: give at least one field.');
          return {
            data: await this.projects.update(
              m,
              p.id,
              await this.find.dto(UpdateProjectDto, patch),
            ),
            detail: `${p.key}: project changed`,
          };
        },
        archive: async (a) => {
          const { p, m } = await this.find.scope(
            ctx,
            need(a.project, 'project', 'archive'),
            { role: 'admin' },
          );
          await this.projects.setArchived(m, p.id, true);
          return {
            data: { archived: p.key, restorable: true },
            detail: `${p.key} archived`,
          };
        },
        restore: async (a) => {
          const p = await this.find.project(
            ctx,
            need(a.project, 'project', 'restore'),
            true,
          );
          const m = this.find.projectAdmin(ctx, p);
          await this.projects.setArchived(m, p.id, false);
          return { data: { restored: p.key }, detail: `${p.key} restored` };
        },
        star: async (a) => {
          const { p, m } = await this.find.scope(
            ctx,
            need(a.project, 'project', 'star'),
          );
          const starred = a.starred ?? true;
          await this.projects.star(m, p.id, starred);
          return {
            data: { project: p.key, starred },
            detail: `${p.key}: star ${starred ? 'on' : 'off'}`,
          };
        },
        create: async (a) => {
          const m = this.find.admin(ctx);
          const created = await this.projects.create(
            m,
            await this.find.dto(
              CreateProjectDto,
              defined({
                key: need(a.key, 'key', 'create'),
                name: need(a.name, 'name', 'create'),
                description: a.description,
                defaultEnvironment: a.default_environment,
              }),
            ),
          );
          return {
            data: { id: created.id, key: created.key, name: created.name },
            detail: `${created.key} created`,
          };
        },
      },
    );
  }

  private suitesTool(ctx: McpContext) {
    return defineTool(
      'suites',
      {
        project: projectArg,
        suite: z
          .string()
          .max(500)
          .optional()
          .describe(
            d(
              'get|update|delete',
              'Suite name, path ("e2e/client/auth") or id',
            ),
          ),
        name: z.string().max(120).optional().describe(d('create|update')),
        description: z
          .string()
          .max(1000)
          .optional()
          .describe(d('create|update')),
        parent: z
          .string()
          .max(500)
          .optional()
          .describe(
            d(
              'create|update',
              'Parent suite/folder: name, path or id; "none" = top level',
            ),
          ),
        kind: z.enum(SUITE_KINDS).optional().describe(d('create|update')),
        position: z.number().int().min(0).optional().describe(d('update')),
        testomat_suites: z
          .array(z.string().max(120))
          .min(1)
          .max(200)
          .optional()
          .describe(
            d('testomat_import', 'Ids from testomat_list, with all below them'),
          ),
        into: z
          .string()
          .max(500)
          .optional()
          .describe(
            d('testomat_import', 'Suite or folder to put them in; top level'),
          ),
        case_status: z
          .enum(['draft', 'active'])
          .optional()
          .describe(d('testomat_import', 'Default draft')),
      },
      {
        list: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const list = await this.suites.list(p.id);
          const names = new Map(list.map((s) => [s.id, s.name]));
          const paths = pathsOf(list);
          return {
            data: list.map((s) => ({
              id: s.id,
              name: s.name,
              kind: s.kind,
              path: paths.get(s.id),
              parent: s.parentId ? (names.get(s.parentId) ?? null) : null,
              description: s.description || null,
              cases: s.caseCount,
            })),
            detail: `${p.key}: ${list.length} suites`,
          };
        },
        get: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const id = await this.find.suiteId(
            p.id,
            need(a.suite, 'suite', 'get'),
          );
          if (!id) throw invalid('`suite` must name a suite.');
          const suite = await this.suites.require(p.id, id);
          const { data, meta } = await this.cases.list(p.id, {
            suiteId: id,
            pageSize: 100,
          });
          return {
            data: {
              id: suite.id,
              name: suite.name,
              kind: suite.kind,
              description: suite.description || null,
              total_cases: meta?.total,
              cases: data.map(caseSummary),
            },
            detail: `${p.key}: ${suite.name}`,
          };
        },
        create: async (a) => {
          const p = await this.find.project(ctx, a.project);
          this.find.writable(ctx, p);
          const created = await this.suites.create(
            p.id,
            await this.find.dto(
              CreateSuiteDto,
              defined({
                name: need(a.name, 'name', 'create'),
                description: a.description,
                kind: a.kind,
                parentId: await this.find.optionalSuite(p.id, a.parent),
              }),
            ),
          );
          return {
            data: { id: created.id, name: created.name, kind: created.kind },
            detail: `${p.key}: suite ${created.name} created`,
          };
        },
        update: async (a) => {
          const p = await this.find.project(ctx, a.project);
          this.find.writable(ctx, p);
          const id = await this.find.suiteId(
            p.id,
            need(a.suite, 'suite', 'update'),
          );
          if (!id) throw invalid('`suite` must name a suite.');
          const updated = await this.suites.update(
            p.id,
            id,
            await this.find.dto(
              UpdateSuiteDto,
              defined({
                name: a.name,
                description: a.description,
                kind: a.kind,
                position: a.position,
                parentId: await this.find.optionalSuite(p.id, a.parent),
              }),
            ),
          );
          return {
            data: { id: updated.id, name: updated.name, kind: updated.kind },
            detail: `${p.key}: suite ${updated.name} updated`,
          };
        },
        delete: async (a) => {
          const p = await this.find.project(ctx, a.project);
          this.find.writable(ctx, p);
          const id = await this.find.suiteId(
            p.id,
            need(a.suite, 'suite', 'delete'),
          );
          if (!id) throw invalid('`suite` must name a suite.');
          await this.suites.delete(p.id, id);
          return { data: { deleted: id }, detail: `${p.key}: suite deleted` };
        },
        testomat_list: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, {
            role: 'member',
            feature: 'integrations',
          });
          return {
            data: await this.testomat.listSuites(m, p.id, {}),
            detail: `${p.key}: Testomat.io suites`,
          };
        },
        testomat_import: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, {
            role: 'member',
            feature: 'integrations',
          });
          return {
            data: await this.testomat.importSuites(
              m,
              p.id,
              await this.find.dto(
                ImportTestomatDto,
                defined({
                  suiteIds: need(
                    a.testomat_suites,
                    'testomat_suites',
                    'testomat_import',
                  ),
                  targetSuiteId: await this.find.optionalSuite(p.id, a.into),
                  defaultStatus: a.case_status,
                }),
              ),
            ),
            detail: `${p.key}: imported from Testomat.io`,
          };
        },
      },
    );
  }

  private testsTool(ctx: McpContext) {
    return defineTool(
      'tests',
      {
        project: projectArg,
        test: z
          .string()
          .max(64)
          .optional()
          .describe(
            d(
              'get|history|results|update|delete|restore|restore_version',
              'Test case code, e.g. "PAY-12"',
            ),
          ),
        tests: z
          .array(z.string().max(64))
          .min(1)
          .max(200)
          .optional()
          .describe(
            d('bulk_update|bulk_delete|bulk_restore', 'Test case codes'),
          ),
        version: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe(d('restore_version', 'Number from history')),
        query: z
          .string()
          .max(100)
          .optional()
          .describe(d('list|deleted', 'Text in the title, module or code')),
        last_result: z
          .array(z.enum(testResult.enumValues))
          .max(7)
          .optional()
          .describe(d('list', 'Any of these last results')),
        owner: z
          .string()
          .max(254)
          .optional()
          .describe(
            d('list|create|update|bulk_update', 'Owner email, "me" or "none"'),
          ),
        ...caseFields,
        title: caseFields.title.describe(
          d('create|update', '3-300 characters'),
        ),
        suite: caseFields.suite.describe(
          d(
            'list|create|update|bulk_update',
            'Suite name, path ("client/auth") or id; "none" = no suite',
          ),
        ),
        status: caseFields.status.describe(
          d('list|create|update|bulk_update', 'create defaults to draft'),
        ),
        priority: caseFields.priority.describe(
          d('list|create|update|bulk_update'),
        ),
        type: caseFields.type.describe(d('list|create|update|bulk_update')),
        automated: caseFields.automated.describe(
          d('list|create|update|bulk_update'),
        ),
        tags: caseFields.tags.describe(
          d(
            'list|create|update',
            'list: cases with any of these; create/update: the full tag list',
          ),
        ),
        steps: caseFields.steps.describe(
          d('create|update', 'Replaces all steps on update'),
        ),
        format: caseFields.format.describe(
          d(
            'create|update',
            'steps (default), or markdown/gherkin text in body',
          ),
        ),
        add_tags: z
          .array(z.string().max(40))
          .max(20)
          .optional()
          .describe(d('bulk_update')),
        remove_tags: z
          .array(z.string().max(40))
          .max(20)
          .optional()
          .describe(d('bulk_update')),
        cases: z
          .array(z.object(caseFields).extend({ title: z.string().max(300) }))
          .min(1)
          .max(100)
          .optional()
          .describe(
            d(
              'bulk_create',
              'Test cases to create; `suite` here is a name or id',
            ),
          ),
        sort: z.enum(CASE_SORTS).optional().describe(d('list')),
        order: z.enum(['asc', 'desc']).optional().describe(d('list')),
        ...pageArgs,
        ...countArgs(CASE_GROUPS),
      },
      {
        list: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const suite = await this.find.optionalSuite(p.id, a.suite);
          const owner = await this.find.optionalMember(ctx, a.owner);
          if (owner === null)
            throw invalid('Filtering by owner "none" is not supported.');
          const q: ListTestCasesQuery = {
            q: a.query?.trim() || undefined,
            suiteId: suite === null ? 'none' : suite,
            status: a.status && [a.status],
            priority: a.priority && [a.priority],
            type: a.type && [a.type],
            lastResult: a.last_result,
            tags: a.tags,
            automated: a.automated,
            ownerId: owner,
            sort: a.sort,
            order: a.order,
            page: a.page,
            pageSize: a.per_page ?? 20,
          };
          if (a.count) {
            const by = a.group_by ?? 'status';
            const res = await this.cases.countBy(p.id, q, by);
            return {
              data: a.group_by ? groupCounts(by, res) : { total: res.total },
              detail: `${p.key}: ${res.total} cases counted`,
            };
          }
          const { data, meta } = await this.cases.list(p.id, q);
          return {
            data: pageOut(data.map(caseSummary), meta),
            detail: `${p.key}: ${data.length} cases`,
          };
        },
        get: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const c = await this.cases.get(
            p.id,
            await this.find.caseId(p.id, need(a.test, 'test', 'get')),
          );
          return {
            data: {
              code: c.code,
              title: c.title,
              suite: c.suite?.name ?? null,
              module: c.module,
              priority: c.priority,
              type: c.type,
              status: c.status,
              format: c.format,
              automated: c.automated,
              last_result: c.lastResult,
              tags: c.tags,
              owner: c.owner?.name ?? null,
              preconditions: c.preconditions,
              body: c.body,
              steps: c.steps,
              linked_requirements: c.linkedRequirements,
              linked_scripts: c.linkedScripts,
              updated_at: c.updatedAt,
            },
            detail: c.code,
          };
        },
        history: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const id = await this.find.caseId(
            p.id,
            need(a.test, 'test', 'history'),
            true,
          );
          const versions = await this.cases.history(p.id, id);
          return {
            data: versions.slice(0, 30),
            detail: `${p.key}: ${a.test} history`,
          };
        },
        results: async (a) => {
          const { p } = await this.find.scope(ctx, a.project);
          const ref = need(a.test, 'test', 'results');
          return {
            data: await this.results.caseHistory(
              p.id,
              await this.find.caseId(p.id, ref, true),
            ),
            detail: `${p.key}: results of ${ref}`,
          };
        },
        deleted: async (a) => {
          const { p } = await this.find.scope(ctx, a.project);
          const { data, meta } = await this.cases.listArchived(p.id, {
            q: a.query?.trim() || undefined,
            page: a.page,
            pageSize: a.per_page ?? 20,
          });
          return {
            data: pageOut(data, meta),
            detail: `${p.key}: ${data.length} deleted cases`,
          };
        },
        restore_version: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, {
            role: 'member',
          });
          const ref = need(a.test, 'test', 'restore_version');
          const version = need(a.version, 'version', 'restore_version');
          const c = await this.cases.restoreRevision(
            m,
            p.id,
            await this.find.caseId(p.id, ref),
            version,
          );
          return {
            data: { code: c.code, title: c.title, status: c.status },
            detail: `${c.code} back to version ${version}`,
          };
        },
        bulk_delete: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, {
            role: 'member',
          });
          const ids = await this.find.caseIds(
            p.id,
            need(a.tests, 'tests', 'bulk_delete'),
          );
          return {
            data: await this.cases.delete(m, p.id, [...new Set(ids)]),
            detail: `${p.key}: ${ids.length} cases deleted`,
          };
        },
        bulk_restore: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, {
            role: 'member',
          });
          const ids = await this.find.caseIds(
            p.id,
            need(a.tests, 'tests', 'bulk_restore'),
            true,
          );
          return {
            data: await this.cases.bulkRestore(m, p.id, [...new Set(ids)]),
            detail: `${p.key}: ${ids.length} cases restored`,
          };
        },
        create: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const created = await this.cases.create(
            m,
            p.id,
            await this.find.dto(
              CreateTestCaseDto,
              defined({
                ...(await this.caseInput(ctx, p.id, a)),
                title: need(a.title, 'title', 'create'),
                status: a.status ?? 'draft',
              }),
            ),
          );
          return {
            data: {
              code: created.code,
              title: created.title,
              status: created.status,
            },
            detail: `${created.code} created`,
          };
        },
        update: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const id = await this.find.caseId(
            p.id,
            need(a.test, 'test', 'update'),
          );
          const patch = defined({
            ...(await this.caseInput(ctx, p.id, a)),
            title: a.title,
            status: a.status,
          });
          if (!Object.keys(patch).length)
            throw invalid('Nothing to change: give at least one field.');
          const updated = await this.cases.update(
            m,
            p.id,
            id,
            await this.find.dto(UpdateTestCaseDto, patch),
          );
          return {
            data: {
              code: updated.code,
              title: updated.title,
              status: updated.status,
              priority: updated.priority,
              tags: updated.tags,
            },
            detail: `${updated.code} updated`,
          };
        },
        delete: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const ref = need(a.test, 'test', 'delete');
          await this.cases.deleteOne(
            m,
            p.id,
            await this.find.caseId(p.id, ref),
          );
          return {
            data: { deleted: ref, restorable: true },
            detail: `${ref} deleted`,
          };
        },
        restore: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const id = await this.find.caseId(
            p.id,
            need(a.test, 'test', 'restore'),
            true,
          );
          const c = await this.cases.restore(m, p.id, id);
          return {
            data: { code: c.code, title: c.title, status: c.status },
            detail: `${c.code} restored`,
          };
        },
        bulk_update: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const ids = await this.find.caseIds(
            p.id,
            need(a.tests, 'tests', 'bulk_update'),
          );
          const patch = defined({
            status: a.status,
            priority: a.priority,
            type: a.type,
            automated: a.automated,
            suiteId: await this.find.optionalSuite(p.id, a.suite),
            ownerId: await this.find.optionalMember(ctx, a.owner),
            addTags: a.add_tags,
            removeTags: a.remove_tags,
          });
          if (!Object.keys(patch).length)
            throw invalid('Nothing to change: give at least one field.');
          const out = await this.cases.bulkUpdate(
            m,
            p.id,
            [...new Set(ids)],
            await this.find.dto(BulkPatchDto, patch),
          );
          return {
            data: out,
            detail: `${p.key}: ${ids.length} cases bulk-updated`,
          };
        },
        bulk_create: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const rows = need(a.cases, 'cases', 'bulk_create');
          const cases: object[] = [];
          for (const row of rows)
            cases.push(
              defined({
                ...(await this.caseInput(ctx, p.id, row)),
                title: row.title,
                status: row.status ?? 'draft',
              }),
            );
          const { ids } = await this.cases.import(
            m,
            p.id,
            await this.find.dto(ImportTestCasesDto, { cases }),
          );
          const created = [];
          for (const id of ids) {
            const c = await this.cases.get(p.id, id);
            created.push({ code: c.code, title: c.title });
          }
          return {
            data: { created: created.length, cases: created },
            detail: `${p.key}: ${created.length} cases created`,
          };
        },
      },
    );
  }

  private tagsTool(ctx: McpContext) {
    return defineTool(
      'tags',
      {
        project: projectArg,
        tag: z
          .string()
          .max(64)
          .optional()
          .describe(d('update|delete', 'Tag name or id')),
        name: z.string().max(40).optional().describe(d('create|update')),
        color: z
          .string()
          .max(7)
          .optional()
          .describe(d('create|update', 'Hex colour, e.g. "#4f46e5"')),
        enabled: z.boolean().optional().describe(d('create|update')),
      },
      {
        list: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const list = await this.cases.tagList(p.id);
          return {
            data: list.map((t) => ({
              id: t.id,
              name: t.name,
              color: t.color,
              enabled: t.enabled,
              cases: t.caseCount,
            })),
            detail: `${p.key}: ${list.length} tags`,
          };
        },
        create: async (a) => {
          const p = await this.find.project(ctx, a.project);
          this.find.writable(ctx, p);
          const tag = await this.cases.createTag(
            p.id,
            await this.find.dto(
              CreateTagDto,
              defined({
                name: need(a.name, 'name', 'create'),
                color: a.color,
                enabled: a.enabled,
              }),
            ),
          );
          return { data: tag, detail: `${p.key}: tag ${tag.name} created` };
        },
        update: async (a) => {
          const p = await this.find.project(ctx, a.project);
          this.find.writable(ctx, p);
          const id = await this.find.tagId(p.id, need(a.tag, 'tag', 'update'));
          const tag = await this.cases.updateTag(
            p.id,
            id,
            await this.find.dto(
              UpdateTagDto,
              defined({ name: a.name, color: a.color, enabled: a.enabled }),
            ),
          );
          return { data: tag, detail: `${p.key}: tag ${tag.name} updated` };
        },
        delete: async (a) => {
          const p = await this.find.project(ctx, a.project);
          this.find.writable(ctx, p);
          const ref = need(a.tag, 'tag', 'delete');
          await this.cases.deleteTag(p.id, await this.find.tagId(p.id, ref));
          return {
            data: { deleted: ref },
            detail: `${p.key}: tag ${ref} deleted`,
          };
        },
      },
    );
  }

  /** Fields shared by create, update and bulk_create, mapped to the REST DTO names. */
  private async caseInput(
    ctx: McpContext,
    projectId: string,
    a: {
      suite?: string;
      module?: string;
      priority?: (typeof priority.enumValues)[number];
      type?: (typeof testType.enumValues)[number];
      format?: (typeof caseFormat.enumValues)[number];
      preconditions?: string;
      body?: string;
      steps?: z.infer<typeof step>[];
      tags?: string[];
      automated?: boolean;
      owner?: string;
    },
  ) {
    return {
      suiteId: await this.find.optionalSuite(projectId, a.suite),
      ownerId: await this.find.optionalMember(ctx, a.owner),
      module: a.module,
      priority: a.priority,
      type: a.type,
      format: a.format,
      preconditions: a.preconditions,
      body: a.body,
      steps: a.steps,
      tags: a.tags,
      automated: a.automated,
    };
  }
}
