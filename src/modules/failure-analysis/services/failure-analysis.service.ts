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
    const toAnalyze = clustered
      .filter((c) => reanalyze || !c.aiJobId)
      .slice(0, 5);

    const analyzed = [];
    for (const c of toAnalyze) {
      const updated = await this.analyzeCluster(m, projectId, c.id);
      analyzed.push(updated);
    }

    return {
      clusteredCount: clustered.length,
      analyzedCount: analyzed.length,
      clusters: analyzed,
    };
  }

  async analyzeCluster(m: Membership, projectId: string, clusterId: string) {
    const cluster = await this.clusters.findById(projectId, clusterId);
    if (!cluster) throw FailureAnalysisErrors.clusterNotFound();

    const occs = await this.clusters.contextForAi(projectId, clusterId);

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
    ].join(' ');

    const userPrompt = JSON.stringify({
      code: cluster.code,
      title: cluster.title,
      occurrences: cluster.occurrences,
      errorMessage: cluster.errorMessage.slice(0, 2000),
      stackTrace: cluster.stackTrace.slice(0, 3000),
      recentOccurrences: occs.map((o) => ({
        run: `RUN-${o.runNumber}`,
        env: o.environment,
        branch: o.branch,
        caseCode: o.caseCode,
        title: o.title,
        stdout: o.stdout?.slice(0, 800) ?? null,
      })),
    });

    await this.aiJobs.execute(
      job.id,
      target,
      async (call) =>
        call(
          {
            system,
            user: userPrompt,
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
        });
      },
    );

    return this.get(projectId, clusterId);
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
