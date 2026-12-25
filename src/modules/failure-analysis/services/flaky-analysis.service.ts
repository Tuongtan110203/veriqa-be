import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AiJobsService } from '../../ai/services/ai-jobs.service';
import type { Membership } from '../../workspaces/roles';
import { FailureAnalysisErrors } from '../failure-analysis.errors';
import { FLAKY_CAUSES } from '../flaky';
import { FlakyRepository } from '../repositories/flaky.repository';
import { FailureAnalysisService } from './failure-analysis.service';
import { FlakyService } from './flaky.service';

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .transform((s) => s.slice(0, max));

const ReplySchema = z.object({
  cause: z.enum(FLAKY_CAUSES),
  confidence: z.number().min(0).max(1),
  summary: text(800),
  evidence: z.array(text(400)).transform((xs) => xs.slice(0, 6)),
  fixes: z
    .array(
      z.object({
        title: text(160),
        detail: text(800),
        code: z
          .string()
          .nullish()
          .transform((c) => c?.trim().slice(0, 4000) || undefined),
      }),
    )
    .transform((xs) => xs.slice(0, 4)),
});

const REPLY_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['cause', 'confidence', 'summary', 'evidence', 'fixes'],
  properties: {
    cause: { type: 'string', enum: [...FLAKY_CAUSES] },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    summary: { type: 'string' },
    evidence: { type: 'array', items: { type: 'string' } },
    fixes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'detail', 'code'],
        properties: {
          title: { type: 'string' },
          detail: { type: 'string' },
          code: { type: ['string', 'null'] },
        },
      },
    },
  },
};

const SYSTEM = [
  'You are Veriqa AI Flaky Test Analyst. One Playwright test sometimes passes and sometimes fails. Find out why it is unstable and how to make it stable.',
  'Pick exactly one cause: missing_wait (the test acts or asserts before the page is ready), shared_data (tests or parallel runs use the same account or records), test_order (it depends on what ran before), unstable_locator (the locator sometimes matches nothing, several or another element), slow_network (a slow response passes a timeout), environment (only one browser, branch, machine or test environment fails), product_bug (the application itself behaves differently from time to time), unknown (the data does not tell).',
  'Compare the runs: same commit with different results means the code did not change; failures only on one browser, branch or environment point there; failures that take about as long as a timeout point to waiting; different errors each time point to data or environment.',
  '"evidence" holds only facts you can read in the data, each naming its run (RUN-12), browser or error text. Never invent runs, selectors, files or numbers.',
  '"fixes" are concrete, best first. Give "code" only when testCode or the stack trace shows the code to change, as a short Playwright TypeScript snippet; otherwise null. Never advise a fixed sleep (waitForTimeout), more retries or a longer timeout as the fix.',
  'When the data is too thin, use unknown with a low confidence and say in the summary what is missing.',
].join(' ');

/** Asks the AI why a test is flaky. One AI turn; the answer stays on the test until it is asked again. */
@Injectable()
export class FlakyAnalysisService {
  constructor(
    private readonly flaky: FlakyRepository,
    private readonly tests: FlakyService,
    private readonly failures: FailureAnalysisService,
    private readonly aiJobs: AiJobsService,
  ) {}

  async analyze(m: Membership, projectId: string, caseId: string) {
    const test = await this.tests.get(projectId, caseId);
    if (!test.history.length) throw FailureAnalysisErrors.noHistory();

    const unstable = test.history.filter((h) => h.status !== 'passed');
    const newest = unstable[0];
    const [full, facts, script] = await Promise.all([
      newest ? this.flaky.resultText(newest.resultId) : undefined,
      newest ? this.failures.resultFacts(newest.resultId) : undefined,
      this.flaky.scriptOf(caseId),
    ]);

    const { job, target } = await this.aiJobs.begin({
      workspaceId: m.workspaceId,
      projectId,
      userId: m.userId,
      kind: 'failure_analysis',
      tier: 'default',
      input: { flakyTest: test.code },
    });
    const user = JSON.stringify({
      test: { code: test.code, title: test.title },
      flakyScore: test.flakyScore,
      runs: test.history.map((h) => ({
        run: `RUN-${h.runNumber}`,
        status: h.status,
        retries: h.retries,
        browser: h.browser,
        branch: h.branch,
        commit: h.commitSha?.slice(0, 12) ?? null,
        environment: h.environment,
        durationMs: h.durationMs,
        at: h.at,
        error: h.error?.slice(0, 300) ?? null,
      })),
      newestFailure: newest && {
        run: `RUN-${newest.runNumber}`,
        file: newest.filePath
          ? `${newest.filePath}${newest.line ? `:${newest.line}` : ''}`
          : null,
        errorMessage: full?.errorMessage?.slice(0, 2000) ?? null,
        stackTrace: full?.stackTrace?.slice(0, 3000) ?? null,
        stdout: full?.stdout?.slice(0, 1000) ?? null,
        steps: facts?.steps,
        pageSnapshot: facts?.snapshot,
      },
      testCode: script
        ? { path: script.path, content: script.content.slice(0, 12_000) }
        : null,
    });

    await this.aiJobs
      .execute(
        job.id,
        target,
        (call) =>
          call(
            {
              system: SYSTEM,
              user,
              images: facts?.screenshot
                ? [
                    {
                      label: 'Screenshot at the failure',
                      data: facts.screenshot,
                    },
                  ]
                : undefined,
              schema: REPLY_JSON_SCHEMA,
              effort: 'medium',
              maxTokens: 2000,
            },
            ReplySchema,
          ),
        (reply) => this.flaky.saveAnalysis(projectId, caseId, reply),
      )
      .catch((e: unknown) => {
        throw FailureAnalysisErrors.aiFailed(e);
      });
    return this.tests.get(projectId, caseId);
  }
}
