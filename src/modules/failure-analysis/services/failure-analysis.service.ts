import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AiJobsService } from '../../ai/services/ai-jobs.service';
import { NotificationsService } from '../../notifications/services/notifications.service';
import type { Membership } from '../../workspaces/roles';
import {
  FAILURE_CLASSES,
  type ListFailuresQuery,
  type UpdateFailureClusterDto,
} from '../dto/failure-analysis.dto';
import { FailureAnalysisErrors } from '../failure-analysis.errors';
import { FailureClustersRepository } from '../repositories/failure-clusters.repository';
import { FailureClusteringService } from './failure-clustering.service';
import { buffer } from 'node:stream/consumers';
import { FileStorage } from '../../storage/file-storage';

/**
 * AI explanations per "Analyze failures" (each is one AI turn), kept small because the caller waits for them; the
 * rest wait for the next call. The automatic analysis has the project's own limit.
 */
export const AI_PER_CALL = 5;

/** Bigger files are not sent to the AI (cost and context size). */
const MAX_SNAPSHOT_BYTES = 200_000;
const MAX_SCREENSHOT_BYTES = 2_500_000;

const AnalysisReplySchema = z.object({
  title: z.string().min(1).max(160).optional(),
  classification: z.enum(FAILURE_CLASSES),
  confidence: z.number().min(0).max(1),
  evidence: z
    .array(
      z.object({
        label: z.string().min(1),
        detail: z.string().min(1),
        source: z.string().min(1),
      }),
    )
    .max(8),
  hypotheses: z
    .array(
      z.object({
        title: z.string().min(1),
        detail: z.string().min(1),
        confidence: z.number().min(0).max(1),
      }),
    )
    .min(1)
    .max(5),
  investigationSteps: z.array(z.string().min(1)).max(8),
  fixes: z
    .array(
      z.object({
        title: z.string().min(1),
        detail: z.string().min(1),
        code: z.string().optional(),
        target: z.string().min(1),
      }),
    )
    .max(5),
});

const ANALYSIS_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'classification',
    'confidence',
    'evidence',
    'hypotheses',
    'investigationSteps',
    'fixes',
  ],
  properties: {
    title: { type: 'string' },
    classification: { type: 'string', enum: [...FAILURE_CLASSES] },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    evidence: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['label', 'detail', 'source'],
        properties: {
          label: { type: 'string' },
          detail: { type: 'string' },
          source: { type: 'string' },
        },
      },
    },
    hypotheses: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'detail', 'confidence'],
        properties: {
          title: { type: 'string' },
          detail: { type: 'string' },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
        },
      },
    },
    investigationSteps: { type: 'array', items: { type: 'string' } },
    fixes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'detail', 'target'],
        properties: {
          title: { type: 'string' },
          detail: { type: 'string' },
          code: { type: 'string' },
          target: { type: 'string' },
        },
      },
    },
  },
};

@Injectable()
export class FailureAnalysisService {
  constructor(
    private readonly clusters: FailureClustersRepository,
    private readonly clustering: FailureClusteringService,
    private readonly aiJobs: AiJobsService,
    private readonly notifications: NotificationsService,
    private readonly storage: FileStorage,
  ) {}

  async list(m: Membership, projectId: string, query: ListFailuresQuery) {
    return this.clusters.list(
      projectId,
      { ...this.filtersOf(m, query), sort: query.sort },
      { page: query.page, pageSize: query.pageSize },
    );
  }

  /** Counts for the list's filter tabs, with the same filters. */
  facets(m: Membership, projectId: string, query: ListFailuresQuery) {
    return this.clusters.facets(projectId, this.filtersOf(m, query));
  }

  private filtersOf(m: Membership, query: ListFailuresQuery) {
    return {
      q: query.q,
      classification: query.classification,
      status: query.status,
      runId: query.runId,
      assigneeId: query.assignee === 'me' ? m.userId : undefined,
    };
  }

  async get(projectId: string, clusterId: string) {
    const cluster = await this.clusters.findById(projectId, clusterId);
    if (!cluster) throw FailureAnalysisErrors.clusterNotFound();
    return cluster;
  }

  /** By the number in the cluster code (FA-3 → 3). */
  async getByNumber(projectId: string, number: number) {
    const id = await this.clusters.findIdByNumber(projectId, number);
    if (!id) throw FailureAnalysisErrors.clusterNotFound();
    return this.get(projectId, id);
  }

  async analyzeRun(
    m: Membership,
    projectId: string,
    runId: string,
    reanalyze = false,
  ) {
    const clustered = await this.clustering.clusterRunFailures(
      projectId,
      runId,
    );
    const waiting = clustered.filter((c) => reanalyze || !c.aiJobId);
    const toAnalyze = waiting.slice(0, AI_PER_CALL);

    const analyzed = [];
    for (const c of toAnalyze) {
      const updated = await this.analyzeCluster(m, projectId, c.id);
      analyzed.push(updated);
    }

    return {
      clusteredCount: clustered.length,
      analyzedCount: analyzed.length,
      /** clusters still without an AI explanation (AI_PER_CALL per call): analyze again for the rest */
      pending: waiting.length - analyzed.length,
      clusters: analyzed,
    };
  }

  settings(projectId: string) {
    return this.clusters.autoSettings(projectId);
  }

  async setSettings(
    m: Membership,
    projectId: string,
    dto: { autoAnalyzeWithAi?: boolean; maxGroupsPerRun?: number },
  ) {
    await this.clusters.setAuto(
      projectId,
      { on: dto.autoAnalyzeWithAi, limit: dto.maxGroupsPerRun },
      m.userId,
    );
    return this.settings(projectId);
  }

  async analyzeCluster(m: Membership, projectId: string, clusterId: string) {
    const cluster = await this.clusters.findById(projectId, clusterId);
    if (!cluster) throw FailureAnalysisErrors.clusterNotFound();

    const occs = await this.clusters.contextForAi(projectId, clusterId);
    const facts = await this.factsFor(projectId, occs);

    const { job, target } = await this.aiJobs.begin({
      workspaceId: m.workspaceId,
      projectId,
      userId: m.userId,
      kind: 'failure_analysis',
      tier: 'default',
      input: { clusterId, code: cluster.code },
    });

    const system = [
      'You are Veriqa AI Failure Analyst. Analyze a test failure cluster.',
      'Separate MEASURED FACTS ("evidence" — directly observed in errorMessage, stackTrace, stdout, or run history) from AI REASONING ("hypotheses" — inferred root causes).',
      'Classify into exactly one of: product_bug, test_script_issue, environment, flaky_timing, test_data.',
      'Confidence values must be between 0 and 1. Keep investigationSteps actionable and fixes concrete.',
      'Use everything given: testHistory (did these tests pass before, on which branch/commit — a test that passed until a new commit points at the change; one that never passed points at the test or its data), steps (what ran before it broke), pageSnapshot (the page as Playwright saw it at the failure) and the screenshot.',
      'A login or setup step failing because an account, password or record does not exist or is wrong is test_data or environment, not product_bug, unless the evidence shows the application itself is broken.',
      'If personClassification is set, a person decided the class: keep it and explain the failure consistently with it.',
    ].join(' ');

    const userPrompt = JSON.stringify({
      code: cluster.code,
      title: cluster.title,
      occurrences: cluster.occurrences,
      errorMessage: cluster.errorMessage.slice(0, 2000),
      stackTrace: cluster.stackTrace.slice(0, 3000),
      personClassification:
        cluster.classifiedBy === 'user' ? cluster.classification : null,
      recentOccurrences: occs.map((o) => ({
        run: `RUN-${o.runNumber}`,
        env: o.environment,
        branch: o.branch,
        commit: o.commitSha?.slice(0, 12) ?? null,
        caseCode: o.caseCode,
        title: o.title,
        file: o.filePath ? `${o.filePath}${o.line ? `:${o.line}` : ''}` : null,
        browser: o.browser,
        attempt: o.retries + 1,
        stdout: o.stdout?.slice(0, 1500) ?? null,
      })),
      testHistory: facts.history,
      steps: facts.steps,
      pageSnapshot: facts.snapshot,
    });

    await this.aiJobs
      .execute(
        job.id,
        target,
        async (call) =>
          call(
            {
              system,
              user: userPrompt,
              images: facts.screenshot
                ? [
                    {
                      label: 'Screenshot at the failure',
                      data: facts.screenshot,
                    },
                  ]
                : undefined,
              schema: ANALYSIS_JSON_SCHEMA,
              effort: 'medium',
              maxTokens: 2500,
            },
            AnalysisReplySchema,
          ),
        async (reply) => {
          await this.clusters.updateAnalysis(projectId, clusterId, {
            title: reply.title,
            classification: reply.classification,
            confidence: reply.confidence,
            evidence: reply.evidence,
            hypotheses: reply.hypotheses,
            investigationSteps: reply.investigationSteps,
            fixes: reply.fixes,
            aiJobId: job.id,
            keepClassification: cluster.classifiedBy === 'user',
          });
        },
      )
      .catch((e: unknown) => {
        throw FailureAnalysisErrors.aiFailed(e);
      });

    return this.get(projectId, clusterId);
  }

  /**
   * What the AI sees besides the error: each affected test's recent history, the steps and the page snapshot
   * and screenshot of the newest failure. Missing files are simply left out.
   */
  private async factsFor(
    projectId: string,
    occs: Awaited<ReturnType<FailureClustersRepository['contextForAi']>>,
  ) {
    const newest = occs[0];
    const tests = new Map<
      string,
      { testCaseId: string | null; title: string }
    >();
    for (const o of occs)
      tests.set(o.testCaseId ?? o.title, {
        testCaseId: o.testCaseId,
        title: o.title,
      });
    const history = await Promise.all(
      [...tests.values()].slice(0, 3).map(async (t) => ({
        test: t.title,
        results: (await this.clusters.testHistory(projectId, t)).map((h) => ({
          run: `RUN-${h.runNumber}`,
          status: h.status,
          branch: h.branch,
          commit: h.commitSha?.slice(0, 12) ?? null,
          at: h.at,
        })),
      })),
    );
    if (!newest)
      return { history, steps: [], snapshot: null, screenshot: null };
    return { history, ...(await this.resultFacts(newest.resultId)) };
  }

  /** The steps of one result, and the page snapshot and screenshot taken when it failed (null when missing). */
  async resultFacts(resultId: string) {
    const [steps, files] = await Promise.all([
      this.clusters.stepsOf(resultId),
      this.clusters.evidenceFiles(resultId),
    ]);
    const snapshot =
      files.snapshot && files.snapshot.size <= MAX_SNAPSHOT_BYTES
        ? ((await this.readFile(files.snapshot.key))
            ?.toString('utf8')
            .slice(0, 8_000) ?? null)
        : null;
    const screenshot =
      files.screenshot && files.screenshot.size <= MAX_SCREENSHOT_BYTES
        ? ((await this.readFile(files.screenshot.key))?.toString('base64') ??
          null)
        : null;
    return {
      steps: steps.map((st) => ({
        step: st.action.slice(0, 200),
        status: st.status,
        error: st.actual ? st.actual.slice(0, 300) : undefined,
      })),
      snapshot,
      screenshot,
    };
  }

  private async readFile(key: string) {
    try {
      const obj = await this.storage.get(key);
      return obj ? await buffer(obj.body) : null;
    } catch {
      return null;
    }
  }

  async update(
    m: Membership,
    projectId: string,
    clusterId: string,
    dto: UpdateFailureClusterDto,
  ) {
    const existing = await this.clusters.findById(projectId, clusterId);
    if (!existing) throw FailureAnalysisErrors.clusterNotFound();

    if (dto.assigneeId) {
      const ok = await this.clusters.isWorkspaceMember(
        m.workspaceId,
        dto.assigneeId,
      );
      if (!ok) throw FailureAnalysisErrors.assigneeNotFound();
    }

    const updated = await this.clusters.updateCluster(
      projectId,
      clusterId,
      m.userId,
      dto,
    );
    // only a new assignee is told; saving the same person again tells nobody
    if (dto.assigneeId && dto.assigneeId !== existing.assignee?.id)
      await this.notifications.send({
        projectId,
        to: [dto.assigneeId],
        except: m.userId,
        kind: 'mention',
        event: 'assigned',
        title: 'A failure was assigned to you',
        body: `${existing.code} ${existing.title}`,
        href: `/failure-analysis?project=${projectId}`,
      });
    return updated;
  }
}
