import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  BUG_RESOLUTIONS,
  BUG_SEVERITIES,
  BUG_STATUSES,
  CreateBugCommentDto,
  CreateBugDto,
  UpdateBugDto,
} from '../../bugs/dto/bugs.dto';
import { BUG_GROUPS } from '../../bugs/repositories/bugs.repository';
import { BugsService } from '../../bugs/services/bugs.service';
import {
  LinkTestCaseDto,
  UpdateRequirementDto,
  UploadRequirementDto,
} from '../../requirements/dto/requirements.dto';
import { RequirementsService } from '../../requirements/services/requirements.service';
import { WorkspaceErrors } from '../../workspaces/workspaces.errors';
import { allowedCommands } from '../mcp.catalog';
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
} from '../mcp.tool-kit';
import { McpLookupService } from './mcp-lookup.service';

type Bug = Awaited<ReturnType<BugsService['get']>>;
type Requirement = Awaited<ReturnType<RequirementsService['get']>>;

const bugSummary = (b: Omit<Bug, 'comments' | 'attachments'>) => ({
  bug: b.code,
  id: b.id,
  title: b.title,
  status: b.status,
  resolution: b.resolution,
  severity: b.severity,
  priority: b.priority,
  assignee: b.assignee?.name ?? null,
  qa_assignee: b.qaAssignee?.name ?? null,
  test: b.testCaseCode,
  run: b.runNumber,
  updated_at: b.updatedAt,
});

/** `requirements` and `bugs`. */
@Injectable()
export class McpTrackingTools {
  constructor(
    private readonly requirements: RequirementsService,
    private readonly bugs: BugsService,
    private readonly find: McpLookupService,
  ) {}

  tools(ctx: McpContext): ToolDef[] {
    return [this.requirementsTool(ctx), this.bugsTool(ctx)];
  }

  private requirementsTool(ctx: McpContext) {
    return defineTool(
      'requirements',
      {
        project: projectArg,
        requirement: z
          .string()
          .max(64)
          .optional()
          .describe(
            d(
              'get|update|link|unlink|analyze',
              'Requirement code ("REQ-2") or id',
            ),
          ),
        title: z
          .string()
          .max(200)
          .optional()
          .describe(d('create|update', '3-200 characters')),
        text: z
          .string()
          .max(200_000)
          .optional()
          .describe(d('create', 'The requirement in Markdown or plain text')),
        module: z
          .string()
          .max(80)
          .optional()
          .describe(d('update', 'Module/area; "" clears it')),
        analyze: z
          .boolean()
          .optional()
          .describe(
            d(
              'create',
              'Also let the AI list acceptance criteria (needs the analyze command)',
            ),
          ),
        test: z
          .string()
          .max(64)
          .optional()
          .describe(d('link|unlink', 'Test case code')),
        criteria: z
          .array(z.string().max(20))
          .max(50)
          .optional()
          .describe(d('link', 'Acceptance criteria codes, e.g. ["AC-1"]')),
      },
      {
        list: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const list = await this.requirements.list(p.id);
          return {
            data: list.map((r) => ({
              requirement: r.code,
              id: r.id,
              title: r.title,
              module: r.module,
              source: r.source,
              status: r.status,
              criteria: r.criteriaCount,
              covered: r.coveredCount,
            })),
            detail: `${p.key}: ${list.length} requirements`,
          };
        },
        get: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const id = await this.find.requirementId(
            p.id,
            need(a.requirement, 'requirement', 'get'),
          );
          return this.requirementOut(
            p.key,
            await this.requirements.get(p.id, id),
          );
        },
        create: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const title = need(a.title, 'title', 'create');
          const text = need(a.text, 'text', 'create');
          if (
            a.analyze &&
            !allowedCommands(
              'requirements',
              ctx.permission,
              ctx.disabledTools,
            ).some((c) => c.name === 'analyze')
          )
            throw WorkspaceErrors.insufficientRole('member');
          const buffer = Buffer.from(text, 'utf8');
          const created = await this.requirements.upload(
            m,
            p.id,
            {
              originalname: `${title.replace(/[\\/:*?"<>|]/g, ' ').slice(0, 200)}.md`,
              size: buffer.length,
              buffer,
            },
            await this.find.dto(UploadRequirementDto, {
              title,
              autoAnalyze: a.analyze ?? false,
            }),
          );
          return this.requirementOut(p.key, created);
        },
        update: async (a) => {
          const p = await this.find.project(ctx, a.project);
          this.find.writable(ctx, p);
          const id = await this.find.requirementId(
            p.id,
            need(a.requirement, 'requirement', 'update'),
          );
          const patch = defined({
            title: a.title,
            module: a.module === '' ? null : a.module,
          });
          if (!Object.keys(patch).length)
            throw invalid('Give `title` or `module`.');
          await this.requirements.update(
            p.id,
            id,
            await this.find.dto(UpdateRequirementDto, patch),
          );
          return this.requirementOut(
            p.key,
            await this.requirements.get(p.id, id),
          );
        },
        link: async (a) => {
          const p = await this.find.project(ctx, a.project);
          this.find.writable(ctx, p);
          const id = await this.find.requirementId(
            p.id,
            need(a.requirement, 'requirement', 'link'),
          );
          const caseId = await this.find.caseId(
            p.id,
            need(a.test, 'test', 'link'),
          );
          return this.requirementOut(
            p.key,
            await this.requirements.link(
              p.id,
              id,
              caseId,
              await this.find.dto(
                LinkTestCaseDto,
                defined({ criteria: a.criteria }),
              ),
            ),
          );
        },
        unlink: async (a) => {
          const p = await this.find.project(ctx, a.project);
          this.find.writable(ctx, p);
          const id = await this.find.requirementId(
            p.id,
            need(a.requirement, 'requirement', 'unlink'),
          );
          const caseId = await this.find.caseId(
            p.id,
            need(a.test, 'test', 'unlink'),
          );
          return this.requirementOut(
            p.key,
            await this.requirements.unlink(p.id, id, caseId),
          );
        },
        analyze: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const id = await this.find.requirementId(
            p.id,
            need(a.requirement, 'requirement', 'analyze'),
          );
          await this.requirements.analyze(m, p.id, id);
          return this.requirementOut(
            p.key,
            await this.requirements.get(p.id, id),
          );
        },
      },
    );
  }

  private requirementOut(projectKey: string, r: Requirement) {
    return {
      data: {
        requirement: r.code,
        id: r.id,
        title: r.title,
        module: r.module,
        source: r.source,
        status: r.status,
        summary: r.summary,
        error: r.error,
        criteria: r.criteria,
        linked_tests: r.linkedCases,
      },
      detail: `${projectKey} ${r.code}`,
    };
  }

  private bugsTool(ctx: McpContext) {
    const text = (n: number, cmds = 'create|update') =>
      z.string().max(n).optional().describe(d(cmds));
    return defineTool(
      'bugs',
      {
        project: projectArg,
        bug: z
          .string()
          .max(64)
          .optional()
          .describe(d('get|update|delete|comment', 'Bug code ("BUG-4") or id')),
        title: z
          .string()
          .max(300)
          .optional()
          .describe(d('create|update', '3-300 characters')),
        description: text(20_000),
        steps_to_reproduce: text(20_000),
        expected_result: text(5000),
        actual_result: text(5000),
        environment: text(80),
        found_in_version: text(80),
        fixed_in_version: text(80),
        severity: z
          .enum(BUG_SEVERITIES)
          .optional()
          .describe(d('list|create|update')),
        priority: z
          .enum(BUG_SEVERITIES)
          .optional()
          .describe(d('create|update')),
        status: z.enum(BUG_STATUSES).optional().describe(d('list|update')),
        resolution: z
          .enum(BUG_RESOLUTIONS)
          .optional()
          .describe(
            d('update', 'Only with status resolved, closed or rejected'),
          ),
        assignee: z
          .string()
          .max(254)
          .optional()
          .describe(
            d(
              'list|create|update',
              'Developer who fixes it: email, "me" or "none" (list: "me" = developer or QA)',
            ),
          ),
        qa_assignee: z
          .string()
          .max(254)
          .optional()
          .describe(
            d('create|update', 'Tester who verifies: email, "me" or "none"'),
          ),
        test: z
          .string()
          .max(64)
          .optional()
          .describe(d('list|create', 'Test case code the bug is about')),
        query: z
          .string()
          .max(200)
          .optional()
          .describe(d('list', 'Text in the title or code')),
        body: z.string().max(5000).optional().describe(d('comment')),
        ...pageArgs,
        ...countArgs(BUG_GROUPS),
      },
      {
        list: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const who = a.assignee?.trim().toLowerCase();
          const q = {
            q: a.query?.trim() || undefined,
            status: a.status && [a.status],
            severity: a.severity,
            assignee:
              who === undefined || who === 'me' || who === 'none'
                ? who
                : ((await this.find.member(ctx, who)) ?? undefined),
            testCaseId: a.test
              ? await this.find.caseId(p.id, a.test, true)
              : undefined,
            page: a.page,
            pageSize: a.per_page ?? 20,
          };
          if (a.count) {
            const by = a.group_by ?? 'status';
            const res = await this.bugs.countBy(ctx.membership, p.id, q, by);
            return {
              data: a.group_by ? groupCounts(by, res) : { total: res.total },
              detail: `${p.key}: ${res.total} bugs counted`,
            };
          }
          const { data, meta } = await this.bugs.list(ctx.membership, p.id, q);
          return {
            data: pageOut(data.map(bugSummary), meta),
            detail: `${p.key}: ${data.length} bugs`,
          };
        },
        get: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const id = await this.find.bugId(
            ctx.membership,
            p.id,
            need(a.bug, 'bug', 'get'),
          );
          return this.bugOut(p.key, await this.bugs.get(p.id, id));
        },
        create: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const created = await this.bugs.create(
            m,
            p.id,
            await this.find.dto(
              CreateBugDto,
              defined({
                ...(await this.bugInput(ctx, a)),
                title: need(a.title, 'title', 'create'),
                testCaseId: a.test
                  ? await this.find.caseId(p.id, a.test)
                  : undefined,
              }),
            ),
          );
          return this.bugOut(p.key, await this.bugs.get(p.id, created.id));
        },
        update: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const id = await this.find.bugId(
            m,
            p.id,
            need(a.bug, 'bug', 'update'),
          );
          const patch = defined({
            ...(await this.bugInput(ctx, a)),
            title: a.title,
            status: a.status,
            resolution: a.resolution,
            fixedInVersion: a.fixed_in_version,
          });
          if (!Object.keys(patch).length)
            throw invalid('Nothing to change: give at least one field.');
          // The API drops a resolution on an open bug; tell the assistant instead.
          if (a.resolution) {
            const status = a.status ?? (await this.bugs.get(p.id, id)).status;
            if (!['resolved', 'closed', 'rejected'].includes(status))
              throw invalid(
                '`resolution` needs status resolved, closed or rejected.',
              );
          }
          await this.bugs.update(
            m,
            p.id,
            id,
            await this.find.dto(UpdateBugDto, patch),
          );
          return this.bugOut(p.key, await this.bugs.get(p.id, id));
        },
        delete: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const ref = need(a.bug, 'bug', 'delete');
          await this.bugs.delete(m, p.id, await this.find.bugId(m, p.id, ref));
          return { data: { deleted: ref }, detail: `${p.key}: ${ref} deleted` };
        },
        comment: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const id = await this.find.bugId(
            m,
            p.id,
            need(a.bug, 'bug', 'comment'),
          );
          await this.bugs.comment(
            m,
            p.id,
            id,
            await this.find.dto(CreateBugCommentDto, {
              body: need(a.body, 'body', 'comment'),
            }),
          );
          return this.bugOut(p.key, await this.bugs.get(p.id, id));
        },
      },
    );
  }

  private async bugInput(
    ctx: McpContext,
    a: {
      description?: string;
      steps_to_reproduce?: string;
      expected_result?: string;
      actual_result?: string;
      environment?: string;
      found_in_version?: string;
      severity?: (typeof BUG_SEVERITIES)[number];
      priority?: (typeof BUG_SEVERITIES)[number];
      assignee?: string;
      qa_assignee?: string;
    },
  ) {
    return {
      description: a.description,
      stepsToReproduce: a.steps_to_reproduce,
      expectedResult: a.expected_result,
      actualResult: a.actual_result,
      environment: a.environment,
      foundInVersion: a.found_in_version,
      severity: a.severity,
      priority: a.priority,
      assigneeId: await this.find.optionalMember(ctx, a.assignee),
      qaAssigneeId: await this.find.optionalMember(ctx, a.qa_assignee),
    };
  }

  private bugOut(projectKey: string, b: Bug) {
    return {
      data: {
        ...bugSummary(b),
        environment: b.environment,
        found_in_version: b.foundInVersion,
        fixed_in_version: b.fixedInVersion,
        reporter: b.reporter?.name ?? null,
        description: b.description,
        steps_to_reproduce: b.stepsToReproduce,
        expected_result: b.expectedResult,
        actual_result: b.actualResult,
        attachments: b.attachments.map((f) => f.name),
        comments: b.comments.map((c) => ({
          author: c.author?.name ?? null,
          body: c.body,
          at: c.createdAt,
        })),
      },
      detail: `${projectKey} ${b.code}`,
    };
  }
}
