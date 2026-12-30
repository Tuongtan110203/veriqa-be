import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { environment, runKind, runStatus } from '../../../db/schema';
import { TriggerCiDto } from '../../executions/dto/ci-connection.dto';
import {
  BulkUpdateResultsDto,
  CommentDto,
  UpdateResultDto,
  UpdateStepDto,
} from '../../executions/dto/results.dto';
import {
  CreateRunDto,
  MANUAL_RESULTS,
  RerunDto,
  UpdateRunDto,
} from '../../executions/dto/runs.dto';
import { ExecutionErrors } from '../../executions/executions.errors';
import { RUN_GROUPS } from '../../executions/repositories/runs.repository';
import { CiSelectionService } from '../../executions/services/ci-selection.service';
import {
  EvidenceService,
  MAX_ATTACHMENTS_PER_RESULT,
} from '../../executions/services/evidence.service';
import { EvidenceUploadsService } from '../../executions/services/evidence-uploads.service';
import { ResultsService } from '../../executions/services/results.service';
import { RunsService } from '../../executions/services/runs.service';
import {
  FAILURE_CLASSES,
  FAILURE_STATUSES,
  UpdateFailureClusterDto,
} from '../../failure-analysis/dto/failure-analysis.dto';
import { FailureAnalysisService } from '../../failure-analysis/services/failure-analysis.service';
import { FlakyService } from '../../failure-analysis/services/flaky.service';
import {
  clip,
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

type Run = Awaited<ReturnType<RunsService['get']>>;
const runSummary = (r: Run) => ({
  run: r.number,
  id: r.id,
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
  retest: r.retest,
  flaky: r.flaky,
  skipped: r.skipped,
  untested: r.untested,
  quarantined: r.quarantined,
  progress: r.progress,
  started_at: r.startedAt,
  finished_at: r.finishedAt,
});

const runArg = z
  .string()
  .min(1)
  .max(64)
  .describe('Run number ("12", "RUN-12") or id');

/** `runs`, `results` and `failures`. */
@Injectable()
export class McpRunTools {
  constructor(
    private readonly runs: RunsService,
    private readonly results: ResultsService,
    private readonly evidence: EvidenceService,
    private readonly uploads: EvidenceUploadsService,
    private readonly failures: FailureAnalysisService,
    private readonly flaky: FlakyService,
    private readonly ci: CiSelectionService,
    private readonly find: McpLookupService,
  ) {}

  tools(ctx: McpContext): ToolDef[] {
    return [this.runsTool(ctx), this.resultsTool(ctx), this.failuresTool(ctx)];
  }

  private runsTool(ctx: McpContext) {
    return defineTool(
      'runs',
      {
        project: projectArg,
        run: runArg
          .optional()
          .describe(
            d('get|update|complete|reopen|rerun|delete', 'Run number or id'),
          ),
        name: z
          .string()
          .max(200)
          .optional()
          .describe(d('create|update|rerun', '3-200 characters')),
        description: z
          .string()
          .max(5000)
          .optional()
          .describe(d('create|update')),
        environment: z
          .enum(environment.enumValues)
          .optional()
          .describe(d('list|create|update', 'Required for create')),
        build: z.string().max(100).optional().describe(d('create|update')),
        tests: z
          .array(z.string().max(64))
          .max(2000)
          .optional()
          .describe(
            d(
              'create|trigger_ci',
              'Test case codes to include. trigger_ci takes up to 200 automated ones',
            ),
          ),
        suites: z
          .array(z.string().max(120))
          .max(200)
          .optional()
          .describe(
            d(
              'create|trigger_ci',
              'Suite names or ids (with their sub-suites). trigger_ci runs only their automated tests',
            ),
          ),
        tags: z
          .array(z.string().max(40))
          .max(20)
          .optional()
          .describe(
            d(
              'trigger_ci',
              'Run the automated tests with any of these tags. Without suites, tags and tests the workflow runs its default tests',
            ),
          ),
        all: z
          .boolean()
          .optional()
          .describe(d('create', 'Include every active test case')),
        assignee: z
          .string()
          .max(254)
          .optional()
          .describe(
            d('create', 'Assign every test to this person (email or "me")'),
          ),
        kind: z.enum(runKind.enumValues).optional().describe(d('list')),
        status: z
          .array(z.enum(runStatus.enumValues))
          .max(5)
          .optional()
          .describe(d('list')),
        query: z
          .string()
          .max(200)
          .optional()
          .describe(d('list', 'Text in the name, build, branch or number')),
        statuses: z
          .array(z.enum(MANUAL_RESULTS))
          .min(1)
          .max(6)
          .optional()
          .describe(
            d(
              'rerun',
              'Which results to copy (default failed, blocked, retest)',
            ),
          ),
        branch: z
          .string()
          .max(100)
          .optional()
          .describe(
            d('trigger_ci', "Defaults to the connection's default branch"),
          ),
        ...pageArgs,
        ...countArgs(RUN_GROUPS),
      },
      {
        list: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const q = {
            kind: a.kind,
            status: a.status,
            environment: a.environment,
            q: a.query?.trim() || undefined,
            page: a.page,
            pageSize: a.per_page ?? 20,
          };
          if (a.count) {
            const by = a.group_by ?? 'status';
            const res = await this.runs.countBy(p.id, q, by);
            return {
              data: a.group_by ? groupCounts(by, res) : { total: res.total },
              detail: `${p.key}: ${res.total} runs counted`,
            };
          }
          const { data, meta } = await this.runs.list(p.id, q);
          return {
            data: pageOut(data.map(runSummary), meta),
            detail: `${p.key}: ${data.length} runs`,
          };
        },
        get: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const run = await this.find.run(p.id, need(a.run, 'run', 'get'));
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
              test: full.caseCode,
              result_id: full.id,
              title: full.title,
              status: full.status,
              browser: full.browser,
              error: clip(full.errorMessage, 1500),
              stack_trace: clip(full.stackTrace, 1500),
              actual_result: full.actualResult || null,
            });
          }
          return {
            data: {
              ...runSummary(run),
              description: run.description || null,
              ci_url: run.ciUrl,
              report_url: run.reportUrl,
              failed_total: meta?.total,
              failures,
            },
            detail: `${p.key} run #${run.number}`,
          };
        },
        create: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const suiteIds: string[] = [];
          for (const s of a.suites ?? []) {
            const id = await this.find.suiteId(p.id, s);
            if (id) suiteIds.push(id);
          }
          const run = await this.runs.create(
            m,
            p.id,
            await this.find.dto(
              CreateRunDto,
              defined({
                name: need(a.name, 'name', 'create'),
                environment: need(a.environment, 'environment', 'create'),
                description: a.description,
                build: a.build,
                caseIds: a.tests?.length
                  ? [...new Set(await this.find.caseIds(p.id, a.tests))]
                  : undefined,
                suiteIds: suiteIds.length ? suiteIds : undefined,
                all: a.all,
                assigneeId: await this.find.optionalMember(ctx, a.assignee),
              }),
            ),
          );
          return {
            data: runSummary(await this.runs.get(p.id, run.id)),
            detail: `${p.key}: run #${run.number} created`,
          };
        },
        update: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const run = await this.find.run(p.id, need(a.run, 'run', 'update'));
          const patch = defined({
            name: a.name,
            description: a.description,
            environment: a.environment,
            build: a.build,
          });
          if (!Object.keys(patch).length)
            throw invalid('Nothing to change: give at least one field.');
          await this.runs.update(
            m,
            p.id,
            run.id,
            await this.find.dto(UpdateRunDto, patch),
          );
          return {
            data: runSummary(await this.runs.get(p.id, run.id)),
            detail: `${p.key}: run #${run.number} updated`,
          };
        },
        complete: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const run = await this.find.run(p.id, need(a.run, 'run', 'complete'));
          await this.runs.complete(m, p.id, run.id);
          const done = await this.runs.get(p.id, run.id);
          return {
            data: runSummary(done),
            detail: `${p.key}: run #${run.number} → ${done.status}`,
          };
        },
        reopen: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const run = await this.find.run(p.id, need(a.run, 'run', 'reopen'));
          await this.runs.reopen(m, p.id, run.id);
          return {
            data: runSummary(await this.runs.get(p.id, run.id)),
            detail: `${p.key}: run #${run.number} reopened`,
          };
        },
        rerun: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const run = await this.find.run(p.id, need(a.run, 'run', 'rerun'));
          const created = await this.runs.rerun(
            m,
            p.id,
            run.id,
            await this.find.dto(
              RerunDto,
              defined({ statuses: a.statuses, name: a.name }),
            ),
          );
          return {
            data: runSummary(await this.runs.get(p.id, created.id)),
            detail: `${p.key}: run #${run.number} rerun as #${created.number}`,
          };
        },
        delete: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const run = await this.find.run(p.id, need(a.run, 'run', 'delete'));
          await this.runs.delete(m, p.id, run.id);
          return {
            data: { deleted: run.number },
            detail: `${p.key}: run #${run.number} deleted`,
          };
        },
        trigger_ci: async (a) => {
          const p = await this.find.project(ctx, a.project);
          this.find.writable(ctx, p);
          // a choice that cannot be used must never start the workflow's default tests instead
          if (a.all !== undefined)
            throw invalid(
              'trigger_ci takes `suites`, `tags` and `tests`, not `all`.',
            );
          if ([a.suites, a.tags, a.tests].some((list) => list?.length === 0))
            throw invalid(
              '`suites`, `tags` and `tests` cannot be empty: leave them out to run what the workflow runs by default.',
            );
          const suiteIds: string[] = [];
          for (const s of a.suites ?? []) {
            const id = await this.find.suiteId(p.id, s);
            if (!id) throw invalid('trigger_ci needs a suite, not "none".');
            suiteIds.push(id);
          }
          const tags: string[] = [];
          for (const t of a.tags ?? [])
            tags.push((await this.find.tag(p.id, t)).name);
          const testCaseIds = a.tests?.length
            ? [...new Set(await this.find.caseIds(p.id, a.tests))]
            : undefined;
          const { runId, ...started } = await this.ci.trigger(
            {
              workspaceId: ctx.membership.workspaceId,
              userId: ctx.membership.userId,
            },
            p.id,
            await this.find.dto(
              TriggerCiDto,
              defined({
                branch: a.branch?.trim() || undefined,
                suiteIds: suiteIds.length ? [...new Set(suiteIds)] : undefined,
                tags: tags.length ? [...new Set(tags)] : undefined,
                testCaseIds,
              }),
            ),
          );
          const run = await this.runs.get(p.id, runId);
          return {
            data: { ...started, runId, run: run.number, name: run.name },
            detail: `${p.key}: run #${run.number} ${run.name} on ${started.branch}`,
          };
        },
      },
    );
  }

  private resultsTool(ctx: McpContext) {
    return defineTool(
      'results',
      {
        project: projectArg,
        run: runArg,
        test: z
          .string()
          .max(64)
          .optional()
          .describe(
            d(
              'get|update|update_step|comment|attachments_upload',
              'Case code in this run ("PAY-12") or result id',
            ),
          ),
        tests: z
          .array(z.string().max(64))
          .min(1)
          .max(2000)
          .optional()
          .describe(d('bulk_update', 'Case codes or result ids')),
        status: z
          .enum([...MANUAL_RESULTS, 'flaky'])
          .optional()
          .describe(
            d(
              'list|update|bulk_update|update_step',
              'flaky only as a list filter',
            ),
          ),
        assignee: z
          .string()
          .max(254)
          .optional()
          .describe(d('list|update|bulk_update', 'Email, "me" or "none"')),
        actual_result: z
          .string()
          .max(10_000)
          .optional()
          .describe(d('update', 'What actually happened')),
        duration_ms: z.number().int().min(0).optional().describe(d('update')),
        step: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe(
            d(
              'update_step|attachments_upload',
              'Step number, from 1. attachments_upload: leave out to attach to the whole test',
            ),
          ),
        files: z
          .array(z.string().min(1).max(500))
          .min(1)
          .max(MAX_ATTACHMENTS_PER_RESULT)
          .optional()
          .describe(
            d(
              'attachments_upload',
              'File names with extension, e.g. ["login.png", "flow.webm"]: images, video, PDF, text/log, JSON, HAR, ZIP',
            ),
          ),
        actual: z
          .string()
          .max(5000)
          .optional()
          .describe(d('update_step', 'What actually happened at this step')),
        body: z.string().max(5000).optional().describe(d('comment')),
        query: z
          .string()
          .max(200)
          .optional()
          .describe(d('list', 'Text in the title, code or suite')),
        ...pageArgs,
      },
      {
        list: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const run = await this.find.run(p.id, a.run);
          const assignee =
            a.assignee === undefined
              ? undefined
              : ['me', 'none'].includes(a.assignee.trim().toLowerCase())
                ? a.assignee.trim().toLowerCase()
                : ((await this.find.member(ctx, a.assignee)) ?? 'none');
          const { data, meta } = await this.results.list(
            ctx.membership,
            p.id,
            run.id,
            {
              status: a.status && [a.status],
              assignee,
              q: a.query?.trim() || undefined,
              page: a.page,
              pageSize: a.per_page ?? 50,
            },
          );
          return {
            data: pageOut(
              data.map((r) => ({
                test: r.caseCode,
                result_id: r.id,
                title: r.title,
                suite: r.suiteName,
                status: r.status,
                browser: r.browser,
                assignee: r.assignee?.name ?? null,
                executed_at: r.executedAt,
                steps: r.stepCount,
                comments: r.commentCount,
              })),
              meta,
            ),
            detail: `${p.key} run #${run.number}: ${data.length} tests`,
          };
        },
        get: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const run = await this.find.run(p.id, a.run);
          const id = await this.find.resultId(
            ctx.membership,
            p.id,
            run.id,
            need(a.test, 'test', 'get'),
          );
          const r = await this.results.get(p.id, run.id, id);
          return {
            data: {
              test: r.caseCode,
              result_id: r.id,
              title: r.title,
              suite: r.suiteName,
              status: r.status,
              browser: r.browser,
              assignee: r.assignee?.name ?? null,
              executed_by: r.executedBy?.name ?? null,
              executed_at: r.executedAt,
              duration_ms: r.durationMs,
              preconditions: r.preconditions,
              body: r.body,
              steps: r.steps.map((s, i) => ({ step: i + 1, ...s })),
              actual_result: r.actualResult || null,
              error: clip(r.errorMessage, 3000),
              stack_trace: clip(r.stackTrace, 3000),
              attachments: r.attachments.map((f) => ({
                name: f.name,
                type: f.contentType,
              })),
              comments: r.comments.map((c) => ({
                author: c.author?.name ?? null,
                body: c.body,
                at: c.createdAt,
              })),
            },
            detail: `${p.key} run #${run.number} ${r.caseCode ?? r.id}`,
          };
        },
        update: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const run = await this.find.run(p.id, a.run);
          const id = await this.find.resultId(
            m,
            p.id,
            run.id,
            need(a.test, 'test', 'update'),
          );
          const patch = defined({
            status: a.status,
            actualResult: a.actual_result,
            durationMs: a.duration_ms,
            assigneeId: await this.find.optionalMember(ctx, a.assignee),
          });
          if (!Object.keys(patch).length)
            throw invalid('Nothing to change: give at least one field.');
          await this.results.update(
            m,
            p.id,
            run.id,
            id,
            await this.find.dto(UpdateResultDto, patch),
          );
          const r = await this.results.get(p.id, run.id, id);
          return {
            data: { test: r.caseCode, result_id: r.id, status: r.status },
            detail: `${p.key} run #${run.number} ${r.caseCode} → ${r.status}`,
          };
        },
        bulk_update: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const run = await this.find.run(p.id, a.run);
          const ids: string[] = [];
          for (const ref of need(a.tests, 'tests', 'bulk_update'))
            ids.push(await this.find.resultId(m, p.id, run.id, ref));
          const patch = defined({
            status: a.status,
            assigneeId: await this.find.optionalMember(ctx, a.assignee),
          });
          if (!Object.keys(patch).length)
            throw invalid('Give `status` or `assignee`.');
          await this.results.bulkUpdate(
            m,
            p.id,
            run.id,
            await this.find.dto(BulkUpdateResultsDto, {
              ids: [...new Set(ids)],
              ...patch,
            }),
          );
          return {
            data: runSummary(await this.runs.get(p.id, run.id)),
            detail: `${p.key} run #${run.number}: ${ids.length} tests updated`,
          };
        },
        update_step: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const run = await this.find.run(p.id, a.run);
          const id = await this.find.resultId(
            m,
            p.id,
            run.id,
            need(a.test, 'test', 'update_step'),
          );
          const n = need(a.step, 'step', 'update_step');
          const before = await this.results.get(p.id, run.id, id);
          const target = before.steps[n - 1];
          if (!target) throw ExecutionErrors.stepNotFound();
          const patch = defined({ status: a.status, actual: a.actual });
          if (!Object.keys(patch).length)
            throw invalid('Give `status` or `actual`.');
          await this.results.updateStep(
            m,
            p.id,
            run.id,
            id,
            target.id,
            await this.find.dto(UpdateStepDto, patch),
          );
          const r = await this.results.get(p.id, run.id, id);
          return {
            data: {
              test: r.caseCode,
              status: r.status,
              step: { step: n, ...r.steps[n - 1] },
            },
            detail: `${p.key} run #${run.number} ${r.caseCode} step ${n}`,
          };
        },
        comment: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const run = await this.find.run(p.id, a.run);
          const id = await this.find.resultId(
            m,
            p.id,
            run.id,
            need(a.test, 'test', 'comment'),
          );
          const { body } = await this.find.dto(CommentDto, {
            body: need(a.body, 'body', 'comment'),
          });
          const c = await this.evidence.addComment(m, p.id, run.id, id, body);
          return {
            data: { id: c?.id, body: c?.body },
            detail: `${p.key} run #${run.number}: comment added`,
          };
        },
        attachments_upload: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const run = await this.find.run(p.id, a.run);
          const id = await this.find.resultId(
            m,
            p.id,
            run.id,
            need(a.test, 'test', 'attachments_upload'),
          );
          const files = need(a.files, 'files', 'attachments_upload');
          const r = await this.results.get(p.id, run.id, id);
          const step = a.step === undefined ? undefined : r.steps[a.step - 1];
          if (a.step !== undefined && !step)
            throw ExecutionErrors.stepNotFound();
          const { uploads, expiresAt } = await this.uploads.issue(
            m,
            {
              projectId: p.id,
              runId: run.id,
              resultId: id,
              stepId: step?.id,
            },
            files,
          );
          return {
            data: {
              test: r.caseCode,
              result_id: id,
              step: a.step ?? null,
              uploads: uploads.map((u) => ({
                name: u.name,
                upload_url: u.url,
              })),
              expires_at: expiresAt,
              next: 'Nothing is attached yet. Send each file to its own upload_url as multipart/form-data, field "file": curl -sS -F "file=@<path>" "<upload_url>" (curl.exe in Windows PowerShell). A link takes one file, once, up to 25 MB; after an error the same link can be tried again until it expires.',
            },
            detail: `${p.key} run #${run.number} ${r.caseCode ?? id}: ${uploads.length} upload links`,
          };
        },
      },
    );
  }

  private failuresTool(ctx: McpContext) {
    return defineTool(
      'failures',
      {
        project: projectArg,
        failure: z
          .string()
          .max(64)
          .optional()
          .describe(d('get|analyze|update', 'Cluster code, e.g. "FA-3"')),
        run: runArg.optional().describe(d('analyze_run', 'Run number or id')),
        reanalyze: z
          .boolean()
          .optional()
          .describe(d('analyze_run', 'Analyse clusters that already have one')),
        status: z.enum(FAILURE_STATUSES).optional().describe(d('list|update')),
        classification: z
          .enum(FAILURE_CLASSES)
          .optional()
          .describe(d('list|update')),
        assignee: z
          .string()
          .max(254)
          .optional()
          .describe(d('update', 'Email, "me" or "none"')),
        query: z.string().max(200).optional().describe(d('list')),
        test: z
          .string()
          .max(64)
          .optional()
          .describe(
            d(
              'flaky|quarantine',
              'Test case code; with flaky: its history and the AI explanation',
            ),
          ),
        quarantined: z
          .boolean()
          .optional()
          .describe(d('quarantine', 'false releases it')),
        min_score: z
          .number()
          .min(0)
          .max(1)
          .optional()
          .describe(d('flaky', 'Lowest flakiness score, 0-1')),
        quarantined_only: z.boolean().optional().describe(d('flaky')),
        ...pageArgs,
      },
      {
        list: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const page = a.page ?? 1;
          const pageSize = a.per_page ?? 20;
          const { items, total } = await this.failures.list(
            ctx.membership,
            p.id,
            {
              q: a.query?.trim() || undefined,
              status: a.status,
              classification: a.classification,
              page,
              pageSize,
            },
          );
          return {
            data: pageOut(
              items.map((c) => ({
                failure: c.code,
                title: c.title,
                status: c.status,
                classification: c.classification,
                occurrences: c.occurrences,
                affected_tests: c.affectedTests,
                analyzed: !!c.aiJobId,
              })),
              { page, pageSize, total },
            ),
            detail: `${p.key}: ${items.length} clusters`,
          };
        },
        get: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const id = await this.find.clusterId(
            p.id,
            need(a.failure, 'failure', 'get'),
          );
          return this.cluster(p.key, await this.failures.get(p.id, id));
        },
        analyze: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const id = await this.find.clusterId(
            p.id,
            need(a.failure, 'failure', 'analyze'),
          );
          return this.cluster(
            p.key,
            await this.failures.analyzeCluster(m, p.id, id),
          );
        },
        analyze_run: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const run = await this.find.run(
            p.id,
            need(a.run, 'run', 'analyze_run'),
          );
          const out = await this.failures.analyzeRun(
            m,
            p.id,
            run.id,
            a.reanalyze ?? false,
          );
          return {
            data: out,
            detail: `${p.key} run #${run.number} analysed`,
          };
        },
        update: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const id = await this.find.clusterId(
            p.id,
            need(a.failure, 'failure', 'update'),
          );
          const patch = defined({
            status: a.status,
            classification: a.classification,
            assigneeId: await this.find.optionalMember(ctx, a.assignee),
          });
          if (!Object.keys(patch).length)
            throw invalid('Nothing to change: give at least one field.');
          await this.failures.update(
            m,
            p.id,
            id,
            await this.find.dto(UpdateFailureClusterDto, patch),
          );
          return this.cluster(p.key, await this.failures.get(p.id, id));
        },
        flaky: async (a) => {
          const p = await this.find.project(ctx, a.project);
          if (a.test)
            return {
              data: await this.flaky.get(
                p.id,
                await this.find.caseId(p.id, a.test),
              ),
              detail: `${p.key}: ${a.test} history`,
            };
          const page = a.page ?? 1;
          const pageSize = a.per_page ?? 20;
          const res = await this.flaky.list(p.id, {
            minScore: a.min_score,
            quarantinedOnly: a.quarantined_only,
            page,
            pageSize,
          });
          return { data: res, detail: `${p.key}: flaky tests` };
        },
        quarantine: async (a) => {
          const p = await this.find.project(ctx, a.project);
          const m = this.find.writable(ctx, p);
          const ref = need(a.test, 'test', 'quarantine');
          const on = need(a.quarantined, 'quarantined', 'quarantine');
          await this.flaky.quarantine(
            m,
            p.id,
            await this.find.caseId(p.id, ref),
            on,
          );
          return {
            data: { test: ref, quarantined: on },
            detail: `${ref} ${on ? 'quarantined' : 'released'}`,
          };
        },
      },
    );
  }

  private cluster(
    projectKey: string,
    c: Awaited<ReturnType<FailureAnalysisService['get']>>,
  ) {
    return {
      data: {
        failure: c.code,
        title: c.title,
        status: c.status,
        analyzed: !!c.aiJobId,
        classification: c.classification,
        confidence: c.confidence,
        occurrences: c.occurrences,
        test: c.caseCode,
        error: clip(c.errorMessage, 2000),
        stack_trace: clip(c.stackTrace, 2000),
        evidence: c.evidence,
        hypotheses: c.hypotheses,
        investigation_steps: c.investigationSteps,
        fixes: c.fixes,
      },
      detail: `${projectKey} ${c.code}`,
    };
  }
}
