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
import {
  AddCriteriaDto,
  GenerateTestsDto,
  ReviewGeneratedDto,
} from '../../requirements/dto/requirements.dto';
import { ImportNotionDto } from '../../requirements/dto/notion.dto';
import { COVERAGE_DEPTHS, SCENARIO_KINDS } from '../../requirements/prompts';
import { NotionConnectionService } from '../../requirements/services/notion-connection.service';
import { TestGenerationService } from '../../requirements/services/test-generation.service';
import { BugDraftQuery } from '../../bugs/dto/bugs.dto';
import {
  ImportJiraIssuesDto,
  ListJiraIssuesQuery,
  MAX_IMPORT_KEYS,
} from '../../bugs/dto/jira-import.dto';
import { BugAttachmentsService } from '../../bugs/services/bug-attachments.service';
import { JiraImportService } from '../../bugs/services/jira-import.service';
import { EvidenceUploadsService } from '../../executions/services/evidence-uploads.service';
import { ISSUE_PROVIDERS } from '../../projects/dto/project-qa.dto';
import { ProjectQaService } from '../../projects/services/project-qa.service';
import { RequirementsService } from '../../requirements/services/requirements.service';
import type { Membership } from '../../workspaces/roles';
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
  idArg,
  multipartName,
  UPLOAD_NEXT,
  uuidOf,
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
    private readonly generation: TestGenerationService,
    private readonly notion: NotionConnectionService,
    private readonly bugs: BugsService,
    private readonly bugFiles: BugAttachmentsService,
    private readonly jira: JiraImportService,
    private readonly issues: ProjectQaService,
    private readonly uploads: EvidenceUploadsService,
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
              'get|update|delete|link|unlink|analyze|add_criteria|generate|generations|sync_notion',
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
              'create|import_notion',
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
          .describe(d('link', 'Acceptance criteria codes, e.g. ["AC1"]')),
        criteria_texts: z
          .array(z.string().max(1000))
          .min(1)
          .max(10)
          .optional()
          .describe(d('add_criteria')),
        kinds: z
          .array(z.enum(SCENARIO_KINDS))
          .min(1)
          .optional()
          .describe(d('generate', 'Default all')),
        depth: z.enum(COVERAGE_DEPTHS).optional().describe(d('generate')),
        max_cases: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe(d('generate')),
        instructions: z.string().max(2000).optional().describe(d('generate')),
        generation: idArg(
          'generations|review_generated',
          'Generation id; generations: that one with its cases',
        ),
        accept: z
          .array(z.string().max(64))
          .max(200)
          .optional()
          .describe(d('review_generated', 'Ids of generated cases')),
        reject: z
          .array(z.string().max(64))
          .max(200)
          .optional()
          .describe(d('review_generated')),
        restore: z
          .array(z.string().max(64))
          .max(200)
          .optional()
          .describe(d('review_generated', 'Rejected ones to bring back')),
        suite: z
          .string()
          .max(500)
          .optional()
          .describe(
            d(
              'review_generated',
              'Suite for the accepted cases: name, path or id',
            ),
          ),
        case_status: z
          .enum(['draft', 'active'])
          .optional()
          .describe(d('review_generated', 'Default draft')),
        query: z.string().max(120).optional().describe(d('notion_pages')),
        pages: z
          .array(z.string().max(300))
          .min(1)
          .max(15)
          .optional()
          .describe(d('import_notion', 'Ids or addresses of Notion pages')),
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
          if (a.analyze) this.assertMayAnalyze(ctx);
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
        delete: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, {
            role: 'member',
          });
          const ref = need(a.requirement, 'requirement', 'delete');
          await this.requirements.remove(
            m,
            p.id,
            await this.find.requirementId(p.id, ref),
          );
          return { data: { deleted: ref }, detail: `${p.key}: ${ref} deleted` };
        },
        add_criteria: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, {
            role: 'member',
          });
          const id = await this.find.requirementId(
            p.id,
            need(a.requirement, 'requirement', 'add_criteria'),
          );
          return this.requirementOut(
            p.key,
            await this.requirements.addCriteria(
              p.id,
              id,
              await this.find.dto(AddCriteriaDto, {
                texts: need(a.criteria_texts, 'criteria_texts', 'add_criteria'),
              }),
            ),
          );
        },
        generate: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, {
            role: 'member',
          });
          const id = await this.find.requirementId(
            p.id,
            need(a.requirement, 'requirement', 'generate'),
          );
          const { id: generation, status } = await this.generation.generate(
            m,
            p.id,
            id,
            await this.find.dto(
              GenerateTestsDto,
              defined({
                kinds: a.kinds,
                depth: a.depth,
                maxCases: a.max_cases,
                instructions: a.instructions,
              }),
            ),
          );
          return {
            data: {
              generation,
              status,
              next: 'Call generations with this id until its status is succeeded or failed.',
            },
            detail: `${p.key}: test generation started`,
          };
        },
        generations: async (a) => {
          const { p } = await this.find.scope(ctx, a.project);
          if (a.generation)
            return {
              data: await this.generation.get(
                p.id,
                uuidOf(a.generation, 'generation', 'generations'),
              ),
              detail: `${p.key}: generated cases`,
            };
          return {
            data: await this.generation.list(
              p.id,
              await this.find.requirementId(
                p.id,
                need(a.requirement, 'requirement', 'generations'),
              ),
            ),
            detail: `${p.key}: test generations`,
          };
        },
        review_generated: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, {
            role: 'member',
          });
          if (!a.accept?.length && !a.reject?.length && !a.restore?.length)
            throw invalid('Give `accept`, `reject` or `restore`.');
          return {
            data: await this.generation.review(
              m,
              p.id,
              uuidOf(a.generation, 'generation', 'review_generated'),
              await this.find.dto(
                ReviewGeneratedDto,
                defined({
                  accept: a.accept,
                  reject: a.reject,
                  restore: a.restore,
                  suiteId: await this.find.optionalSuite(p.id, a.suite),
                  status: a.case_status ?? 'draft',
                }),
              ),
            ),
            detail: `${p.key}: generated cases reviewed`,
          };
        },
        notion_pages: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, {
            role: 'member',
            feature: 'integrations',
          });
          return {
            data: await this.notion.listPages(
              m,
              a.query?.trim() || undefined,
              p.id,
            ),
            detail: `${p.key}: Notion pages`,
          };
        },
        import_notion: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, {
            role: 'member',
            feature: 'integrations',
          });
          if (a.analyze) this.assertMayAnalyze(ctx);
          const pageIds = need(a.pages, 'pages', 'import_notion');
          return {
            data: await this.requirements.importFromNotion(
              m,
              p.id,
              await this.find.dto(ImportNotionDto, {
                pageIds,
                autoAnalyze: a.analyze ?? false,
              }),
            ),
            detail: `${p.key}: ${pageIds.length} Notion pages imported`,
          };
        },
        sync_notion: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, {
            role: 'member',
            feature: 'integrations',
          });
          const id = await this.find.requirementId(
            p.id,
            need(a.requirement, 'requirement', 'sync_notion'),
          );
          await this.requirements.syncFromNotion(m, p.id, id, {
            reanalyze: false,
          });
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

  /** `analyze: true` on another command must not get around a switched-off `analyze`. */
  private assertMayAnalyze(ctx: McpContext) {
    if (
      !allowedCommands('requirements', ctx.permission, ctx.disabledTools).some(
        (c) => c.name === 'analyze',
      )
    )
      throw WorkspaceErrors.insufficientRole('member');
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
          .describe(
            d(
              'get|update|delete|comment|delete_comment|attachments_upload|delete_attachment|push_issue|jira_sync',
              'Bug code ("BUG-4") or id',
            ),
          ),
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
          .describe(d('list|draft|create', 'Test case code the bug is about')),
        run: z
          .string()
          .max(64)
          .optional()
          .describe(
            d(
              'draft|create',
              'With test: the run it failed in, so that error, steps and evidence come along',
            ),
          ),
        failure: z
          .string()
          .max(64)
          .optional()
          .describe(d('draft|create', 'Failure cluster, e.g. "FA-3"')),
        snapshot: idArg(
          'draft|create',
          'Screenshot of Visual Regression; it becomes rejected',
        ),
        comment: idArg('delete_comment', 'Id from get'),
        attachment: idArg('delete_attachment', 'Id from get'),
        files: z
          .array(z.string().min(1).max(200))
          .min(1)
          .max(20)
          .optional()
          .describe(d('attachments_upload', 'File names with extension')),
        provider: z.enum(ISSUE_PROVIDERS).optional().describe(d('push_issue')),
        issue_keys: z
          .array(z.string().max(60))
          .min(1)
          .max(MAX_IMPORT_KEYS)
          .optional()
          .describe(d('jira_import', 'e.g. ["KAN-12"]')),
        issue_status: z
          .enum(['open', 'done', 'all'])
          .optional()
          .describe(d('jira_issues', 'Default open')),
        issue_type: z
          .enum(['bug', 'all'])
          .optional()
          .describe(d('jira_issues', 'Default bug')),
        page_token: z
          .string()
          .max(2000)
          .optional()
          .describe(d('jira_issues', 'nextPageToken of the answer before')),
        query: z
          .string()
          .max(200)
          .optional()
          .describe(d('list|jira_issues', 'Text in the title or code')),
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
        draft: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, {
            role: 'member',
          });
          const source = defined(await this.bugSource(m, p.id, a));
          if (!Object.keys(source).length)
            throw invalid('Give `test`, `failure` or `snapshot`.');
          return {
            data: await this.bugs.draft(
              m,
              p.id,
              await this.find.dto(BugDraftQuery, source),
            ),
            detail: `${p.key}: bug draft`,
          };
        },
        delete_comment: async (a) => {
          const { p, m, id } = await this.oneBug(ctx, a, 'delete_comment');
          const comment = uuidOf(a.comment, 'comment', 'delete_comment');
          await this.bugs.deleteComment(m, p.id, id, comment);
          return {
            data: { deleted: comment },
            detail: `${p.key}: comment on ${a.bug} deleted`,
          };
        },
        attachments_upload: async (a) => {
          const { p, m, id } = await this.oneBug(ctx, a, 'attachments_upload');
          const { uploads, expiresAt } = this.uploads.issueFor(
            m,
            p.id,
            need(a.files, 'files', 'attachments_upload'),
            (by, file, name) =>
              this.bugFiles.upload(
                by,
                p.id,
                id,
                file && { ...file, originalname: multipartName(name) },
              ),
          );
          return {
            data: {
              bug: a.bug,
              uploads: uploads.map((u) => ({
                name: u.name,
                upload_url: u.url,
              })),
              expires_at: expiresAt,
              next: UPLOAD_NEXT,
            },
            detail: `${p.key}: ${uploads.length} upload links for ${a.bug}`,
          };
        },
        delete_attachment: async (a) => {
          const { p, m, id } = await this.oneBug(ctx, a, 'delete_attachment');
          const file = uuidOf(a.attachment, 'attachment', 'delete_attachment');
          await this.bugFiles.delete(m, p.id, id, file);
          return {
            data: { deleted: file },
            detail: `${p.key}: file of ${a.bug} removed`,
          };
        },
        push_issue: async (a) => {
          const { p, id } = await this.oneBug(
            ctx,
            a,
            'push_issue',
            'integrations',
          );
          return {
            data: await this.issues.pushBugToIssue(
              p.id,
              id,
              need(a.provider, 'provider', 'push_issue'),
            ),
            detail: `${p.key}: ${a.bug} sent to ${a.provider}`,
          };
        },
        jira_issues: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, {
            role: 'member',
            feature: 'integrations',
          });
          return {
            data: await this.jira.list(
              p.id,
              await this.find.dto(
                ListJiraIssuesQuery,
                defined({
                  status: a.issue_status,
                  type: a.issue_type,
                  q: a.query?.trim() || undefined,
                  pageToken: a.page_token,
                }),
              ),
            ),
            detail: `${p.key}: Jira issues`,
          };
        },
        jira_import: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, {
            role: 'member',
            feature: 'integrations',
          });
          const keys = need(a.issue_keys, 'issue_keys', 'jira_import');
          return {
            data: await this.jira.import(
              m,
              p.id,
              await this.find.dto(ImportJiraIssuesDto, { keys }),
            ),
            detail: `${p.key}: ${keys.length} Jira issues imported`,
          };
        },
        jira_sync: async (a) => {
          const { p, m, id } = await this.oneBug(
            ctx,
            a,
            'jira_sync',
            'integrations',
          );
          return {
            data: await this.jira.sync(m, p.id, id),
            detail: `${p.key}: ${a.bug} read again from Jira`,
          };
        },
        create: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          // from a failure the title comes along
          if (!a.failure && !a.snapshot && !a.run)
            need(a.title, 'title', 'create');
          const created = await this.bugs.create(
            m,
            p.id,
            await this.find.dto(
              CreateBugDto,
              defined({
                ...(await this.bugInput(ctx, a)),
                title: a.title,
                ...(await this.bugSource(m, p.id, a)),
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

  private async oneBug(
    ctx: McpContext,
    a: { project: string; bug?: string },
    command: string,
    feature?: 'integrations',
  ) {
    const { p, m } = await this.find.scope(ctx, a.project, {
      role: 'member',
      feature,
    });
    const id = await this.find.bugId(m, p.id, need(a.bug, 'bug', command));
    return { p, m, id };
  }

  /** What a bug is reported from: a test in a run, a test case, a failure cluster or a screenshot. */
  private async bugSource(
    m: Membership,
    projectId: string,
    a: { test?: string; run?: string; failure?: string; snapshot?: string },
  ) {
    if (a.run && !a.test) throw invalid('`run` needs `test`.');
    return {
      resultId: a.run
        ? await this.find.resultId(
            m,
            projectId,
            (await this.find.run(projectId, a.run)).id,
            a.test!,
          )
        : undefined,
      testCaseId:
        a.test && !a.run
          ? await this.find.caseId(projectId, a.test)
          : undefined,
      clusterId: a.failure
        ? await this.find.clusterId(projectId, a.failure)
        : undefined,
      snapshotId: a.snapshot
        ? uuidOf(a.snapshot, 'snapshot', 'create')
        : undefined,
    };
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
        attachments: b.attachments.map((f) => ({ id: f.id, name: f.name })),
        external_issue: b.externalIssueKey
          ? { key: b.externalIssueKey, url: b.externalIssueUrl }
          : null,
        comments: b.comments.map((c) => ({
          id: c.id,
          author: c.author?.name ?? null,
          body: c.body,
          at: c.createdAt,
        })),
      },
      detail: `${projectKey} ${b.code}`,
    };
  }
}
