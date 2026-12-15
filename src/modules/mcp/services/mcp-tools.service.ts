import { Injectable, Logger } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { z } from 'zod';
import { AppException } from '../../../common/app.exception';
import {
  bugResolution,
  bugStatus,
  caseStatus,
  environment,
  healStatus,
  priority,
  testResult,
} from '../../../db/schema';
import type { AuthenticatedApiToken } from '../../api-tokens/services/api-tokens.service';
import { ScriptsService } from '../../automation/services/scripts.service';
import { CreateBugDto, UpdateBugDto } from '../../bugs/dto/bugs.dto';
import { BugsService } from '../../bugs/services/bugs.service';
import { CiConnectionsService } from '../../executions/services/ci-connections.service';
import { ResultsService } from '../../executions/services/results.service';
import { RunsService } from '../../executions/services/runs.service';
import { FailureAnalysisService } from '../../failure-analysis/services/failure-analysis.service';
import { ExplorerService } from '../../explorer/services/explorer.service';
import { HealingService } from '../../healing/services/healing.service';
import { PrImpactService } from '../../pr-impact/services/pr-impact.service';
import { CreateProjectDto } from '../../projects/dto/projects.dto';
import { ProjectErrors } from '../../projects/projects.errors';
import { ProjectsService } from '../../projects/services/projects.service';
import { RequirementsService } from '../../requirements/services/requirements.service';
import { Roles, type ProjectRole } from '../../workspaces/roles';
import { WorkspaceErrors } from '../../workspaces/workspaces.errors';
import {
  CreateTestCaseDto,
  UpdateTestCaseDto,
} from '../../test-management/dto/test-cases.dto';
import { SuitesService } from '../../test-management/services/suites.service';
import { TestCasesService } from '../../test-management/services/test-cases.service';
import { VisualService } from '../../visual/services/visual.service';
import type { Membership } from '../../workspaces/roles';
import {
  MCP_TOOLS,
  type McpPermission,
  type McpToolName,
  permits,
} from '../mcp.catalog';
import { McpRepository } from '../repositories/mcp.repository';

/** Who is calling and what they may do — resolved once per HTTP request. */
export type McpContext = {
  token: AuthenticatedApiToken;
  membership: Membership;
  permission: McpPermission;
  disabledTools: string[];
  client: string;
};

type Outcome = { data: unknown; detail: string };

const project = z
  .string()
  .min(1)
  .max(64)
  .describe('Project key (e.g. "PAY") or id, from list_projects');
const limit = z.number().int().min(1).max(50).optional();

export const toolAllowed = (ctx: McpContext, name: string) => {
  const tool = MCP_TOOLS.find((t) => t.name === name);
  return (
    !!tool &&
    permits(ctx.permission, tool.access) &&
    !ctx.disabledTools.includes(tool.name)
  );
};

/** "PAY-12", "#12", "RUN-12", "FA-12" or "12" → 12. */
const codeNumber = (code: string) => {
  const n = Number(/(\d{1,9})$/.exec(code.trim())?.[1]);
  if (!n)
    throw new AppException(
      400,
      'VALIDATION_FAILED',
      `"${code}" does not end with a number.`,
    );
  return n;
};

/**
 * The MCP tools. Each one calls the same services as the REST API, with the membership of the
 * token's creator, and writes one audit_log entry.
 */
@Injectable()
export class McpToolsService {
  private readonly logger = new Logger(McpToolsService.name);

  constructor(
    private readonly projects: ProjectsService,
    private readonly suites: SuitesService,
    private readonly cases: TestCasesService,
    private readonly requirements: RequirementsService,
    private readonly bugs: BugsService,
    private readonly scripts: ScriptsService,
    private readonly healing: HealingService,
    private readonly visual: VisualService,
    private readonly prImpact: PrImpactService,
    private readonly explorer: ExplorerService,
    private readonly runs: RunsService,
    private readonly results: ResultsService,
    private readonly failures: FailureAnalysisService,
    private readonly ci: CiConnectionsService,
    private readonly repo: McpRepository,
  ) {}

  /** A server exposing only the tools this caller may use. */
  server(ctx: McpContext): McpServer {
    const server = new McpServer(
      { name: 'veriqa', version: '1.0.0' },
      { capabilities: { tools: {} } },
    );

    const add = <S extends z.ZodRawShape>(
      name: McpToolName,
      shape: S,
      handler: (args: z.infer<z.ZodObject<S>>) => Promise<Outcome>,
    ) => {
      if (!toolAllowed(ctx, name)) return;
      const tool = MCP_TOOLS.find((t) => t.name === name)!;
      // Widened on purpose: the SDK cannot infer through our generic shape.
      const inputSchema: z.ZodRawShape = shape;
      server.registerTool(
        name,
        {
          description: tool.description,
          inputSchema,
          annotations: { readOnlyHint: tool.access === 'read' },
        },
        (args) =>
          this.run(ctx, name, () => handler(args as z.infer<z.ZodObject<S>>)),
      );
    };

    add('list_projects', {}, async () => {
      const list = await this.visibleProjects(ctx);
      return {
        data: list.map((p) => ({
          key: p.key,
          id: p.id,
          name: p.name,
          description: p.description,
          testCases: p.testCaseCount,
          automated: p.automatedCount,
        })),
        detail: `${list.length} projects`,
      };
    });

    add(
      'search_test_cases',
      {
        project,
        query: z
          .string()
          .max(100)
          .optional()
          .describe('Text in the title, module or code'),
        tags: z.array(z.string().max(40)).max(10).optional(),
        priority: z.enum(priority.enumValues).optional(),
        lastResult: z.enum(testResult.enumValues).optional(),
        limit,
        page: z.number().int().min(1).max(1000).optional(),
      },
      async (a) => {
        const p = await this.project(ctx, a.project);
        const { data, meta } = await this.cases.list(p.id, {
          q: a.query?.trim() || undefined,
          tags: a.tags,
          priority: a.priority && [a.priority],
          lastResult: a.lastResult && [a.lastResult],
          page: a.page,
          pageSize: a.limit ?? 20,
        });
        return {
          data: {
            total: meta?.total,
            cases: data.map((c) => ({
              code: c.code,
              title: c.title,
              suite: c.suite?.name ?? null,
              priority: c.priority,
              status: c.status,
              automated: c.automated,
              lastResult: c.lastResult,
              tags: c.tags,
            })),
          },
          detail: `${p.key}: ${data.length} cases`,
        };
      },
    );

    add(
      'get_test_case',
      {
        project,
        code: z.string().min(1).max(32).describe('Case code, e.g. "PAY-12"'),
      },
      async (a) => {
        const p = await this.project(ctx, a.project);
        const c = await this.cases.getByNumber(p.id, codeNumber(a.code));
        return {
          data: {
            code: c.code,
            title: c.title,
            suite: c.suite?.name ?? null,
            module: c.module,
            priority: c.priority,
            type: c.type,
            status: c.status,
            automated: c.automated,
            lastResult: c.lastResult,
            tags: c.tags,
            preconditions: c.preconditions,
            body: c.body,
            steps: c.steps,
          },
          detail: c.code,
        };
      },
    );

    add('list_executions', { project, limit }, async (a) => {
      const p = await this.project(ctx, a.project);
      const { data } = await this.runs.list(p.id, { pageSize: a.limit ?? 10 });
      return {
        data: data.map((r) => this.runSummary(r)),
        detail: `${p.key}: ${data.length} runs`,
      };
    });

    add(
      'get_execution',
      {
        project,
        run: z.string().min(1).max(32).describe('Run number, e.g. "12"'),
      },
      async (a) => {
        const p = await this.project(ctx, a.project);
        const run = await this.runs.getByNumber(p.id, codeNumber(a.run));
        const { data, meta } = await this.results.list(
          ctx.membership,
          p.id,
          run.id,
          { status: ['failed', 'blocked', 'flaky'], pageSize: 50 },
        );
        const failures = [];
        for (const row of data) {
          const full = await this.results.get(p.id, run.id, row.id);
          failures.push({
            code: full.caseCode,
            title: full.title,
            status: full.status,
            error: full.errorMessage?.slice(0, 1500) ?? null,
            stackTrace: full.stackTrace?.slice(0, 1500) ?? null,
            actualResult: full.actualResult || null,
          });
        }
        return {
          data: {
            ...this.runSummary(run),
            failedTotal: meta?.total,
            failures,
          },
          detail: `${p.key} run #${run.number}`,
        };
      },
    );

    add(
      'analyze_failure',
      {
        project,
        failure: z
          .string()
          .max(32)
          .optional()
          .describe('Cluster code, e.g. "FA-3". Omit to list the clusters.'),
      },
      async (a) => {
        const p = await this.project(ctx, a.project);
        if (!a.failure) {
          const { items, total } = await this.failures.list(p.id, {
            page: 1,
            pageSize: 20,
          });
          return {
            data: {
              total,
              clusters: items.map((c) => ({
                code: c.code,
                title: c.title,
                status: c.status,
                classification: c.classification,
                occurrences: c.occurrences,
                affectedTests: c.affectedTests,
                analyzed: !!c.aiJobId,
              })),
            },
            detail: `${p.key}: ${items.length} clusters`,
          };
        }
        let cluster = await this.failures.getByNumber(
          p.id,
          codeNumber(a.failure),
        );
        // Calling the AI spends the workspace budget, so reading alone never triggers it.
        if (
          !cluster.aiJobId &&
          permits(ctx.permission, 'run') &&
          p.myRole !== 'none' &&
          p.myRole !== 'viewer'
        )
          cluster = await this.failures.analyzeCluster(
            { ...ctx.membership, role: p.myRole },
            p.id,
            cluster.id,
          );
        return {
          data: {
            code: cluster.code,
            title: cluster.title,
            status: cluster.status,
            analyzed: !!cluster.aiJobId,
            classification: cluster.classification,
            confidence: cluster.confidence,
            occurrences: cluster.occurrences,
            testCase: cluster.caseCode,
            error: cluster.errorMessage.slice(0, 2000),
            stackTrace: cluster.stackTrace?.slice(0, 2000) ?? null,
            evidence: cluster.evidence,
            hypotheses: cluster.hypotheses,
            investigationSteps: cluster.investigationSteps,
            fixes: cluster.fixes,
          },
          detail: `${p.key} ${cluster.code}`,
        };
      },
    );

    add(
      'run_tests',
      {
        project,
        branch: z
          .string()
          .max(100)
          .optional()
          .describe("Defaults to the connection's default branch"),
      },
      async (a) => {
        const p = await this.project(ctx, a.project);
        this.writable(ctx, p);
        const out = await this.ci.trigger(
          p.id,
          { branch: a.branch?.trim() || undefined },
          ctx.membership.userId,
        );
        return {
          data: out,
          detail: `${p.key}: ${out.workflowId} on ${out.branch}`,
        };
      },
    );

    add(
      'create_test_case',
      {
        project,
        title: z.string(),
        preconditions: z.string().optional(),
        priority: z.enum(priority.enumValues).optional(),
        tags: z.array(z.string()).optional(),
        steps: z
          .array(z.object({ action: z.string(), expected: z.string() }))
          .optional(),
      },
      async ({ project: ref, ...fields }) => {
        const p = await this.project(ctx, ref);
        const created = await this.cases.create(
          this.writable(ctx, p),
          p.id,
          await this.validateDto(CreateTestCaseDto, {
            ...fields,
            status: 'draft',
          }),
        );
        return {
          data: { code: created.code, title: created.title, status: 'draft' },
          detail: `${created.code} created`,
        };
      },
    );

    add(
      'update_test_case',
      {
        project,
        code: z.string().min(1).max(32).describe('Case code, e.g. "PAY-12"'),
        title: z.string().optional(),
        preconditions: z.string().optional(),
        priority: z.enum(priority.enumValues).optional(),
        status: z.enum(caseStatus.enumValues).optional(),
        tags: z.array(z.string()).optional(),
        steps: z
          .array(z.object({ action: z.string(), expected: z.string() }))
          .optional(),
      },
      async ({ project: ref, code, ...fields }) => {
        const p = await this.project(ctx, ref);
        const m = this.writable(ctx, p);
        const existing = await this.cases.getByNumber(p.id, codeNumber(code));
        const updated = await this.cases.update(
          m,
          p.id,
          existing.id,
          await this.validateDto(UpdateTestCaseDto, fields),
        );
        return {
          data: {
            code: updated.code,
            title: updated.title,
            status: updated.status,
            priority: updated.priority,
          },
          detail: `${updated.code} updated`,
        };
      },
    );

    add(
      'create_project',
      {
        key: z
          .string()
          .min(2)
          .max(10)
          .describe('2-10 letters/digits, starts with a letter, e.g. "PAY"'),
        name: z.string().min(2).max(80),
        description: z.string().max(500).optional(),
        defaultEnvironment: z.enum(environment.enumValues).optional(),
      },
      async (input) => {
        if (ctx.token.projectId) {
          throw WorkspaceErrors.insufficientRole('admin');
        }
        if (!Roles.atLeast(ctx.membership.role, 'admin')) {
          throw WorkspaceErrors.insufficientRole('admin');
        }
        const created = await this.projects.create(
          ctx.membership,
          await this.validateDto(CreateProjectDto, input),
        );
        return {
          data: { id: created.id, key: created.key, name: created.name },
          detail: `${created.key} created`,
        };
      },
    );

    add('list_requirements', { project }, async (a) => {
      const p = await this.project(ctx, a.project);
      const list = await this.requirements.list(p.id);
      return {
        data: list.map((r) => ({
          id: r.id,
          code: r.code,
          title: r.title,
          source: r.source,
          status: r.status,
          criteriaCount: r.criteriaCount,
          coveredCount: r.coveredCount,
        })),
        detail: `${p.key}: ${list.length} requirements`,
      };
    });

    add(
      'get_requirement',
      {
        project,
        requirement: z
          .string()
          .min(1)
          .max(64)
          .describe('Requirement code (e.g. "REQ-1") or id'),
      },
      async (a) => {
        const p = await this.project(ctx, a.project);
        const id = await this.resolveRequirementId(p.id, a.requirement);
        const req = await this.requirements.get(p.id, id);
        return {
          data: {
            id: req.id,
            code: req.code,
            title: req.title,
            source: req.source,
            status: req.status,
            summary: req.summary,
            criteria: req.criteria,
            linkedCases: req.linkedCases,
          },
          detail: `${p.key} ${req.code}`,
        };
      },
    );

    add(
      'list_bugs',
      {
        project,
        query: z.string().max(100).optional(),
        status: z.array(z.enum(bugStatus.enumValues)).optional(),
        severity: z.enum(priority.enumValues).optional(),
        limit,
      },
      async (a) => {
        const p = await this.project(ctx, a.project);
        const res = await this.bugs.list(ctx.membership, p.id, {
          q: a.query?.trim() || undefined,
          status: a.status,
          severity: a.severity,
          pageSize: a.limit ?? 20,
        });
        return {
          data: {
            total: res.meta?.total,
            bugs: res.data.map((b) => ({
              id: b.id,
              code: b.code,
              title: b.title,
              status: b.status,
              severity: b.severity,
              priority: b.priority,
            })),
          },
          detail: `${p.key}: ${res.data.length} bugs`,
        };
      },
    );

    add(
      'get_bug',
      {
        project,
        bug: z
          .string()
          .min(1)
          .max(64)
          .describe('Bug code (e.g. "BUG-4") or id'),
      },
      async (a) => {
        const p = await this.project(ctx, a.project);
        const id = await this.resolveBugId(p.id, a.bug, ctx.membership);
        const b = await this.bugs.get(p.id, id);
        return {
          data: {
            id: b.id,
            code: b.code,
            title: b.title,
            status: b.status,
            severity: b.severity,
            priority: b.priority,
            environment: b.environment,
            description: b.description,
            stepsToReproduce: b.stepsToReproduce,
            expectedResult: b.expectedResult,
            actualResult: b.actualResult,
            comments: b.comments,
          },
          detail: `${p.key} ${b.code}`,
        };
      },
    );

    add(
      'create_bug',
      {
        project,
        title: z.string().min(3).max(300),
        description: z.string().max(20_000).optional(),
        severity: z.enum(priority.enumValues).optional(),
        priority: z.enum(priority.enumValues).optional(),
        environment: z.string().max(80).optional(),
        stepsToReproduce: z.string().max(10_000).optional(),
        expectedResult: z.string().max(5_000).optional(),
        actualResult: z.string().max(5_000).optional(),
      },
      async ({ project: ref, ...fields }) => {
        const p = await this.project(ctx, ref);
        const m = this.writable(ctx, p);
        const created = await this.bugs.create(
          m,
          p.id,
          await this.validateDto(CreateBugDto, fields),
        );
        return {
          data: {
            id: created.id,
            code: created.code,
            title: created.title,
            status: created.status,
            severity: created.severity,
          },
          detail: `${created.code} created`,
        };
      },
    );

    add(
      'update_bug_status',
      {
        project,
        bug: z
          .string()
          .min(1)
          .max(64)
          .describe('Bug code (e.g. "BUG-4") or id'),
        status: z.enum(bugStatus.enumValues),
        resolution: z.enum(bugResolution.enumValues).optional(),
      },
      async ({ project: ref, bug, ...fields }) => {
        const p = await this.project(ctx, ref);
        const m = this.writable(ctx, p);
        const id = await this.resolveBugId(p.id, bug, ctx.membership);
        const updated = await this.bugs.update(
          m,
          p.id,
          id,
          await this.validateDto(UpdateBugDto, fields),
        );
        return {
          data: {
            id: updated.id,
            code: updated.code,
            status: updated.status,
            resolution: updated.resolution,
          },
          detail: `${updated.code} → ${updated.status}`,
        };
      },
    );

    add('list_scripts', { project }, async (a) => {
      const p = await this.project(ctx, a.project);
      const list = await this.scripts.list(p.id);
      return {
        data: list.map((s) => ({
          id: s.id,
          path: s.path,
          status: s.status,
          testCases: s.testCases,
        })),
        detail: `${p.key}: ${list.length} scripts`,
      };
    });

    add(
      'list_heal_events',
      {
        project,
        status: z.array(z.enum(healStatus.enumValues)).optional(),
      },
      async (a) => {
        const p = await this.project(ctx, a.project);
        const res = await this.healing.list(p.id, a.status);
        return {
          data: {
            counts: res.counts,
            events: res.items.map((e) => ({
              id: e.id,
              status: e.status,
              brokenLocator: e.brokenLocator,
              topConfidence: e.topConfidence,
            })),
          },
          detail: `${p.key}: ${res.items.length} heal events`,
        };
      },
    );

    add(
      'get_heal_event',
      {
        project,
        healEventId: z.string().uuid(),
      },
      async (a) => {
        const p = await this.project(ctx, a.project);
        const h = await this.healing.get(p.id, a.healEventId);
        return {
          data: {
            ...h,
            snapshot: h.snapshot ? h.snapshot.slice(0, 4000) : null,
          },
          detail: `${p.key}: heal ${a.healEventId}`,
        };
      },
    );

    add('list_suites', { project }, async (a) => {
      const p = await this.project(ctx, a.project);
      const list = await this.suites.list(p.id);
      return {
        data: list,
        detail: `${p.key}: ${list.length} suites`,
      };
    });

    add(
      'get_script',
      {
        project,
        scriptId: z.string().uuid(),
      },
      async (a) => {
        const p = await this.project(ctx, a.project);
        const script = await this.scripts.get(p.id, a.scriptId);
        return {
          data: script,
          detail: `${p.key}: ${script.path}`,
        };
      },
    );

    add(
      'list_visual_checks',
      {
        project,
        filter: z
          .enum(['review', 'rejected', 'approved', 'passed', 'all'])
          .optional(),
        limit,
      },
      async (a) => {
        const p = await this.project(ctx, a.project);
        const res = await this.visual.list(p.id, {
          filter: a.filter,
          pageSize: a.limit ?? 20,
        });
        return {
          data: { total: res.meta?.total, items: res.data },
          detail: `${p.key}: ${res.data.length} visual checks`,
        };
      },
    );

    add(
      'get_visual_check',
      {
        project,
        snapshotId: z.string().uuid(),
      },
      async (a) => {
        const p = await this.project(ctx, a.project);
        const snap = await this.visual.get(p.id, a.snapshotId);
        return {
          data: snap,
          detail: `${p.key}: ${snap.name}`,
        };
      },
    );

    add(
      'list_pull_requests',
      {
        project,
        openOnly: z.boolean().optional(),
      },
      async (a) => {
        const p = await this.project(ctx, a.project);
        const res = await this.prImpact.list(p.id, a.openOnly ?? true);
        return {
          data: res,
          detail: `${p.key}: ${res.items.length} PRs`,
        };
      },
    );

    add(
      'get_pull_request',
      {
        project,
        pullRequestId: z.string().uuid(),
      },
      async (a) => {
        const p = await this.project(ctx, a.project);
        const pr = await this.prImpact.get(p.id, a.pullRequestId);
        return {
          data: pr,
          detail: `${p.key} PR #${pr.number}`,
        };
      },
    );

    add('list_explorations', { project }, async (a) => {
      const p = await this.project(ctx, a.project);
      const list = await this.explorer.list(p.id);
      return {
        data: list,
        detail: `${p.key}: ${list.length} explorations`,
      };
    });

    add(
      'get_exploration',
      {
        project,
        sessionId: z.string().uuid(),
      },
      async (a) => {
        const p = await this.project(ctx, a.project);
        const session = await this.explorer.get(p.id, a.sessionId);
        return {
          data: session,
          detail: `${p.key}: exploration ${a.sessionId}`,
        };
      },
    );

    return server;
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
    tool: McpToolName,
    work: () => Promise<Outcome>,
  ): Promise<CallToolResult> {
    try {
      const { data, detail } = await work();
      await this.log(ctx, tool, true, detail);
      return { content: [{ type: 'text', text: JSON.stringify(data) }] };
    } catch (e) {
      let message = 'INTERNAL_ERROR: Something went wrong.';
      if (e instanceof AppException) message = `${e.code}: ${e.message}`;
      else this.logger.error(e instanceof Error ? e.stack : String(e));
      await this.log(ctx, tool, false, message);
      return { isError: true, content: [{ type: 'text', text: message }] };
    }
  }

  /** Active projects of the workspace, narrowed to the token's project when it has one. */
  private async visibleProjects(ctx: McpContext) {
    const all = await this.projects.list(ctx.membership, {});
    return ctx.token.projectId
      ? all.filter((p) => p.id === ctx.token.projectId)
      : all;
  }

  private async project(ctx: McpContext, ref: string) {
    const wanted = ref.trim().toLowerCase();
    const found = (await this.visibleProjects(ctx)).find(
      (p) => p.id === wanted || p.key.toLowerCase() === wanted,
    );
    if (!found) throw ProjectErrors.notFound();
    return found;
  }

  /** The token creator's role in that project; viewers there cannot change anything. */
  private writable(ctx: McpContext, p: { myRole: ProjectRole }) {
    if (p.myRole === 'none') throw ProjectErrors.notFound();
    if (p.myRole === 'viewer') throw WorkspaceErrors.insufficientRole('member');
    return { ...ctx.membership, role: p.myRole };
  }

  private runSummary(r: Awaited<ReturnType<RunsService['get']>>) {
    return {
      run: r.number,
      name: r.name,
      kind: r.kind,
      status: r.status,
      environment: r.environment,
      branch: r.branch,
      build: r.build,
      total: r.total,
      passed: r.passed,
      failed: r.failed,
      blocked: r.blocked,
      flaky: r.flaky,
      skipped: r.skipped,
      untested: r.untested,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
    };
  }

  private async resolveRequirementId(projectId: string, ref: string) {
    const trimmed = ref.trim();
    if (/^[0-9a-f-]{36}$/i.test(trimmed)) return trimmed;
    const num = codeNumber(trimmed);
    const list = await this.requirements.list(projectId);
    const found = list.find((r) => r.number === num);
    if (!found) {
      throw new AppException(
        404,
        'REQUIREMENT_NOT_FOUND',
        'Requirement not found.',
      );
    }
    return found.id;
  }

  private async resolveBugId(
    projectId: string,
    ref: string,
    membership: Membership,
  ) {
    const trimmed = ref.trim();
    if (/^[0-9a-f-]{36}$/i.test(trimmed)) return trimmed;
    const num = codeNumber(trimmed);
    const { data } = await this.bugs.list(membership, projectId, {
      pageSize: 100,
    });
    const found = data.find((b) => b.number === num);
    if (!found) {
      throw new AppException(404, 'BUG_NOT_FOUND', 'Bug not found.');
    }
    return found.id;
  }

  /** Validate input against the same REST DTO rules. */
  private async validateDto<T extends object>(
    cls: new () => T,
    input: object,
  ): Promise<T> {
    const dto = plainToInstance(cls, input);
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    if (errors.length)
      throw new AppException(
        400,
        'VALIDATION_FAILED',
        `Invalid fields: ${errors.map((e) => e.property).join(', ')}.`,
      );
    return dto;
  }
}
