import { Injectable, Logger } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { z } from 'zod';
import { AppException } from '../../../common/app.exception';
import { priority, testResult } from '../../../db/schema';
import type { AuthenticatedApiToken } from '../../api-tokens/services/api-tokens.service';
import { CiConnectionsService } from '../../executions/services/ci-connections.service';
import { ResultsService } from '../../executions/services/results.service';
import { RunsService } from '../../executions/services/runs.service';
import { FailureAnalysisService } from '../../failure-analysis/services/failure-analysis.service';
import { ProjectErrors } from '../../projects/projects.errors';
import { ProjectsService } from '../../projects/services/projects.service';
import { CreateTestCaseDto } from '../../test-management/dto/test-cases.dto';
import { TestCasesService } from '../../test-management/services/test-cases.service';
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
    private readonly cases: TestCasesService,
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
        if (!cluster.aiJobId && permits(ctx.permission, 'run'))
          cluster = await this.failures.analyzeCluster(
            ctx.membership,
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
          ctx.membership,
          p.id,
          await this.caseDto({ ...fields, status: 'draft' }),
        );
        return {
          data: { code: created.code, title: created.title, status: 'draft' },
          detail: `${created.code} created`,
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

  /** Same rules (trimming, lengths, unique tags) as POST /projects/:projectId/test-cases. */
  private async caseDto(input: object) {
    const dto = plainToInstance(CreateTestCaseDto, input);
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
