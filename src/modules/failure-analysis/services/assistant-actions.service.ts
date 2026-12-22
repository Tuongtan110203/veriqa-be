import { Injectable } from '@nestjs/common';
import { and, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { type Database, InjectDb } from '../../../db/database.module';
import {
  assistantActions,
  failureClusters,
  projectMembers,
  projects,
  suites,
  testCases,
} from '../../../db/schema';
import { BugsService } from '../../bugs/services/bugs.service';
import type { BugSeverity } from '../../bugs/dto/bugs.dto';
import { TestCasesService } from '../../test-management/services/test-cases.service';
import type { CreateTestCaseDto } from '../../test-management/dto/test-cases.dto';
import { type Membership, Roles } from '../../workspaces/roles';
import type { FailureClass, FailureStatus } from '../dto/failure-analysis.dto';
import { FailureAnalysisErrors } from '../failure-analysis.errors';
import type { AssistantToolSpec } from './assistant-tools.service';
import { FailureAnalysisService } from './failure-analysis.service';

export const ASSISTANT_ACTION_TOOLS: AssistantToolSpec[] = [
  {
    name: 'propose_create_bug',
    description:
      'Propose creating a new bug in a project (NEVER executes immediately — creates a confirmation card for the user to approve or cancel).',
    args: {
      project: 'required project name or key',
      title: 'required bug title (3-300 chars)',
      description: 'optional bug description',
      severity: 'optional critical | high | medium | low (default medium)',
      environment: 'optional environment name (e.g. staging, production)',
      stepsToReproduce: 'optional steps to reproduce',
      expectedResult: 'optional expected result',
      actualResult: 'optional actual result',
      failureClusterNumber:
        'optional integer failure cluster number to link this bug to',
    },
  },
  {
    name: 'propose_create_test_cases',
    description:
      'Propose creating 1 to 10 draft test cases in a project (NEVER executes immediately — creates a confirmation card for the user to approve).',
    args: {
      project: 'required project name or key',
      suite: 'optional existing suite name',
      cases:
        'required array (1-10) of { title, priority?, type?, preconditions?, tags?, steps?: [{ action, expected }] }',
    },
  },
  {
    name: 'propose_tag_test_cases',
    description:
      'Propose adding and/or removing tags on existing test cases by code (NEVER executes immediately — creates a confirmation card for the user to approve).',
    args: {
      project: 'optional project name or key',
      codes: 'required array (1-20) of test case codes (e.g. ["SD100360"])',
      addTags: 'optional array of tag names to add',
      removeTags: 'optional array of tag names to remove',
    },
  },
  {
    name: 'propose_update_failure_status',
    description:
      'Propose updating a failure cluster status and/or classification (NEVER executes immediately — creates a confirmation card for the user to approve).',
    args: {
      project: 'optional project name or key',
      clusterNumber: 'required failure cluster integer number',
      status: 'optional new | investigating | resolved | ignored',
      classification:
        'optional product_bug | test_script_issue | environment | flaky_timing | test_data',
    },
  },
];

const ACTION_TOOL_NAMES = new Set(ASSISTANT_ACTION_TOOLS.map((t) => t.name));

export function isActionTool(toolName: string): boolean {
  return ACTION_TOOL_NAMES.has(toolName);
}

export interface ActionPreviewPayload {
  projectId: string;
  projectName: string;
  [key: string]: unknown;
}

export interface PendingActionProposal {
  tool: string;
  title: string;
  summary: string;
  payload: ActionPreviewPayload;
}

export interface PublicAssistantAction {
  id: string;
  messageId: string | null;
  tool: string;
  title: string;
  summary: string;
  preview: Record<string, unknown>;
  status: 'pending' | 'executed' | 'cancelled' | 'failed';
  result: Record<string, unknown> | null;
  error: string | null;
  executedAt: string | null;
  createdAt: string;
}

const VALID_SEVERITIES = new Set(['critical', 'high', 'medium', 'low']);
const VALID_CASE_TYPES = new Set([
  'functional',
  'regression',
  'smoke',
  'security',
  'performance',
  'usability',
  'integration',
  'e2e',
  'api',
]);
const VALID_FAILURE_STATUSES = new Set([
  'new',
  'investigating',
  'resolved',
  'ignored',
]);
const VALID_FAILURE_CLASSES = new Set([
  'product_bug',
  'test_script_issue',
  'environment',
  'flaky_timing',
  'test_data',
]);

const asString = (v: unknown, maxLen = 5000): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t ? t.slice(0, maxLen) : undefined;
};

const asStringList = (v: unknown, maxItems = 20, maxLen = 40): string[] => {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== 'string') continue;
    const t = item.trim().slice(0, maxLen);
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
    if (out.length >= maxItems) break;
  }
  return out;
};

function toPublicAction(
  row: typeof assistantActions.$inferSelect,
): PublicAssistantAction {
  const rawPayload = (row.payload ?? {}) as Record<string, unknown>;
  // Strip internal UUIDs from preview where readable names already exist.
  const preview: Record<string, unknown> = { ...rawPayload };
  delete preview.projectId;
  delete preview.suiteId;
  delete preview.clusterId;
  delete preview.caseIds;

  return {
    id: row.id,
    messageId: row.messageId,
    tool: row.tool,
    title: row.title,
    summary: row.summary,
    preview,
    status: row.status as PublicAssistantAction['status'],
    result: (row.result as Record<string, unknown> | null) ?? null,
    error: row.error,
    executedAt: row.executedAt,
    createdAt: row.createdAt,
  };
}

/**
 * Stage 3 — Human-in-the-loop action tools for Veriqa Assistant.
 * Every write tool ONLY creates a server-validated `assistant_actions` proposal.
 * Real domain mutations happen exclusively inside `confirm()` when the user clicks Confirm.
 */
@Injectable()
export class AssistantActionsService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly bugs: BugsService,
    private readonly testCases: TestCasesService,
    private readonly failureAnalysis: FailureAnalysisService,
  ) {}

  async prepareProposal(
    m: Membership,
    toolName: string,
    args: Record<string, unknown> = {},
  ): Promise<
    { ok: true; proposal: PendingActionProposal } | { ok: false; error: string }
  > {
    const visibleToUserId = Roles.atLeast(m.role, 'admin')
      ? undefined
      : m.userId;

    switch (toolName) {
      case 'propose_create_bug':
        return this.prepareCreateBug(m.workspaceId, visibleToUserId, args);
      case 'propose_create_test_cases':
        return this.prepareCreateTestCases(
          m.workspaceId,
          visibleToUserId,
          args,
        );
      case 'propose_tag_test_cases':
        return this.prepareTagTestCases(m.workspaceId, visibleToUserId, args);
      case 'propose_update_failure_status':
        return this.prepareUpdateFailureStatus(
          m.workspaceId,
          visibleToUserId,
          args,
        );
      default:
        return { ok: false, error: `Unknown action tool: ${toolName}` };
    }
  }

  async persistProposals(
    workspaceId: string,
    conversationId: string,
    messageId: string,
    userId: string,
    proposals: PendingActionProposal[],
  ): Promise<PublicAssistantAction[]> {
    if (!proposals.length) return [];
    const rows = await this.db
      .insert(assistantActions)
      .values(
        proposals.map((p) => ({
          workspaceId,
          conversationId,
          messageId,
          userId,
          tool: p.tool,
          title: p.title,
          summary: p.summary,
          payload: p.payload,
          status: 'pending',
        })),
      )
      .returning();
    return rows.map(toPublicAction);
  }

  async listByConversation(
    workspaceId: string,
    userId: string,
    conversationId: string,
  ): Promise<PublicAssistantAction[]> {
    const rows = await this.db
      .select()
      .from(assistantActions)
      .where(
        and(
          eq(assistantActions.workspaceId, workspaceId),
          eq(assistantActions.userId, userId),
          eq(assistantActions.conversationId, conversationId),
        ),
      )
      .orderBy(assistantActions.createdAt);
    return rows.map(toPublicAction);
  }

  async confirm(
    m: Membership,
    actionId: string,
  ): Promise<PublicAssistantAction> {
    const [action] = await this.db
      .select()
      .from(assistantActions)
      .where(
        and(
          eq(assistantActions.id, actionId),
          eq(assistantActions.workspaceId, m.workspaceId),
          eq(assistantActions.userId, m.userId),
        ),
      )
      .limit(1);

    if (!action) throw FailureAnalysisErrors.actionNotFound();
    if (action.status !== 'pending') {
      throw FailureAnalysisErrors.actionNotPending(action.status);
    }

    const payload = action.payload as ActionPreviewPayload;
    // Re-check project visibility at execution time in case permissions changed.
    const visible = await this.visibleProjects(
      m.workspaceId,
      Roles.atLeast(m.role, 'admin') ? undefined : m.userId,
    );
    if (!visible.some((p) => p.id === payload.projectId)) {
      throw FailureAnalysisErrors.actionNotFound();
    }

    try {
      const result = await this.executePayload(m, action.tool, payload);
      const [updated] = await this.db
        .update(assistantActions)
        .set({
          status: 'executed',
          result,
          error: null,
          executedAt: new Date().toISOString(),
        })
        .where(
          and(
            eq(assistantActions.id, action.id),
            eq(assistantActions.status, 'pending'),
          ),
        )
        .returning();
      if (!updated) throw FailureAnalysisErrors.actionNotPending('processed');
      return toPublicAction(updated);
    } catch (e: unknown) {
      const message =
        e instanceof Error ? e.message : 'Failed to execute assistant action.';
      const [failed] = await this.db
        .update(assistantActions)
        .set({
          status: 'failed',
          error: message,
          executedAt: new Date().toISOString(),
        })
        .where(
          and(
            eq(assistantActions.id, action.id),
            eq(assistantActions.status, 'pending'),
          ),
        )
        .returning();
      if (!failed) throw e;
      return toPublicAction(failed);
    }
  }

  async cancel(
    m: Membership,
    actionId: string,
  ): Promise<PublicAssistantAction> {
    const [existing] = await this.db
      .select()
      .from(assistantActions)
      .where(
        and(
          eq(assistantActions.id, actionId),
          eq(assistantActions.workspaceId, m.workspaceId),
          eq(assistantActions.userId, m.userId),
        ),
      )
      .limit(1);

    if (!existing) throw FailureAnalysisErrors.actionNotFound();
    if (existing.status !== 'pending') {
      throw FailureAnalysisErrors.actionNotPending(existing.status);
    }

    const [updated] = await this.db
      .update(assistantActions)
      .set({ status: 'cancelled' })
      .where(
        and(
          eq(assistantActions.id, existing.id),
          eq(assistantActions.status, 'pending'),
        ),
      )
      .returning();
    if (!updated) throw FailureAnalysisErrors.actionNotPending('processed');
    return toPublicAction(updated);
  }

  private async executePayload(
    m: Membership,
    tool: string,
    payload: ActionPreviewPayload,
  ): Promise<Record<string, unknown>> {
    switch (tool) {
      case 'propose_create_bug': {
        const created = await this.bugs.create(m, payload.projectId, {
          title: payload.title as string,
          description: payload.description as string | undefined,
          severity: (payload.severity as BugSeverity) ?? 'medium',
          environment: payload.environment as string | undefined,
          stepsToReproduce: payload.stepsToReproduce as string | undefined,
          expectedResult: payload.expectedResult as string | undefined,
          actualResult: payload.actualResult as string | undefined,
          clusterId: payload.clusterId as string | undefined,
        });
        const bugRecord = created as unknown as {
          id?: string;
          code?: string;
          number?: number;
        };
        const bugId = bugRecord.id ?? '';
        return {
          bugId,
          code:
            bugRecord.code ??
            (bugRecord.number ? `BUG-${bugRecord.number}` : undefined),
          url: bugId ? `/bugs/${bugId}` : '/bugs',
        };
      }
      case 'propose_create_test_cases': {
        const cases = (payload.cases as CreateTestCaseDto[]) ?? [];
        const suiteId = (payload.suiteId as string | null) ?? null;
        const codes: string[] = [];
        for (const item of cases) {
          const created = await this.testCases.create(m, payload.projectId, {
            ...item,
            suiteId,
            status: 'draft',
          });
          const tc = created as unknown as { code?: string; title?: string };
          if (tc.code) codes.push(tc.code);
        }
        return {
          createdCount: cases.length,
          codes,
          url: '/test-cases',
        };
      }
      case 'propose_tag_test_cases': {
        const caseIds = (payload.caseIds as string[]) ?? [];
        const addTags = (payload.addTags as string[]) ?? [];
        const removeTags = (payload.removeTags as string[]) ?? [];
        await this.testCases.bulkUpdate(m, payload.projectId, caseIds, {
          ...(addTags.length ? { addTags } : {}),
          ...(removeTags.length ? { removeTags } : {}),
        });
        return {
          updatedCount: caseIds.length,
          codes: payload.codes,
          addTags,
          removeTags,
          url: '/test-cases',
        };
      }
      case 'propose_update_failure_status': {
        const clusterId = payload.clusterId as string;
        const status = payload.status as FailureStatus | undefined;
        const classification = payload.classification as
          FailureClass | undefined;
        await this.failureAnalysis.update(m, payload.projectId, clusterId, {
          ...(status ? { status } : {}),
          ...(classification ? { classification } : {}),
        });
        return {
          clusterId,
          clusterNumber: payload.clusterNumber,
          status: status ?? payload.currentStatus,
          classification: classification ?? payload.currentClassification,
          url: '/failure-analysis',
        };
      }
      default:
        throw new Error(`Unsupported assistant action tool: ${tool}`);
    }
  }

  private async visibleProjects(
    workspaceId: string,
    visibleToUserId?: string,
    filter?: unknown,
  ) {
    const conds = [
      eq(projects.workspaceId, workspaceId),
      isNull(projects.archivedAt),
    ];
    if (visibleToUserId) {
      conds.push(
        sql`not exists (select 1 from ${projectMembers} pm where pm.project_id = "projects"."id" and pm.user_id = ${visibleToUserId} and pm.hidden)`,
      );
    }
    const f = asString(filter, 120);
    if (f) {
      const pattern = `%${f}%`;
      const c = or(ilike(projects.name, pattern), ilike(projects.key, pattern));
      if (c) conds.push(c);
    }
    return this.db
      .select({ id: projects.id, key: projects.key, name: projects.name })
      .from(projects)
      .where(and(...conds))
      .limit(20);
  }

  private async resolveSingleProject(
    workspaceId: string,
    visibleToUserId: string | undefined,
    filter?: unknown,
  ): Promise<
    { project: { id: string; key: string; name: string } } | { error: string }
  > {
    const list = await this.visibleProjects(
      workspaceId,
      visibleToUserId,
      filter,
    );
    if (list.length === 1) return { project: list[0] };
    if (list.length === 0) {
      return { error: 'Project not found or not visible.' };
    }
    const q = asString(filter, 120)?.toLowerCase();
    if (q) {
      const exact = list.find(
        (p) => p.key.toLowerCase() === q || p.name.toLowerCase() === q,
      );
      if (exact) return { project: exact };
    }
    return {
      error: `Multiple projects match. Please specify one of: ${list.map((p) => `${p.name} (${p.key})`).join(', ')}`,
    };
  }

  private async prepareCreateBug(
    workspaceId: string,
    visibleToUserId: string | undefined,
    args: Record<string, unknown>,
  ): Promise<
    { ok: true; proposal: PendingActionProposal } | { ok: false; error: string }
  > {
    const proj = await this.resolveSingleProject(
      workspaceId,
      visibleToUserId,
      args.project,
    );
    if ('error' in proj) return { ok: false, error: proj.error };

    const title = asString(args.title, 300);
    if (!title || title.length < 3) {
      return { ok: false, error: 'Bug title (3-300 chars) is required.' };
    }

    const rawSev = asString(args.severity, 20)?.toLowerCase();
    const severity = rawSev && VALID_SEVERITIES.has(rawSev) ? rawSev : 'medium';

    let clusterId: string | undefined;
    let clusterTitle: string | undefined;
    let clusterNumber: number | undefined;
    if (args.failureClusterNumber !== undefined) {
      const num = Number(args.failureClusterNumber);
      if (Number.isFinite(num) && num > 0) {
        const [cluster] = await this.db
          .select({
            id: failureClusters.id,
            number: failureClusters.number,
            title: failureClusters.title,
          })
          .from(failureClusters)
          .where(
            and(
              eq(failureClusters.projectId, proj.project.id),
              eq(failureClusters.number, Math.round(num)),
            ),
          )
          .limit(1);
        if (!cluster) {
          return {
            ok: false,
            error: `Failure cluster #${num} not found in project ${proj.project.name}.`,
          };
        }
        clusterId = cluster.id;
        clusterNumber = cluster.number;
        clusterTitle = cluster.title;
      }
    }

    const description = asString(args.description, 10_000);
    const environment = asString(args.environment, 80);
    const stepsToReproduce = asString(args.stepsToReproduce, 10_000);
    const expectedResult = asString(args.expectedResult, 5000);
    const actualResult = asString(args.actualResult, 5000);

    return {
      ok: true,
      proposal: {
        tool: 'propose_create_bug',
        title: `Create bug in ${proj.project.name}`,
        summary: title,
        payload: {
          projectId: proj.project.id,
          projectName: proj.project.name,
          title,
          severity,
          ...(description ? { description } : {}),
          ...(environment ? { environment } : {}),
          ...(stepsToReproduce ? { stepsToReproduce } : {}),
          ...(expectedResult ? { expectedResult } : {}),
          ...(actualResult ? { actualResult } : {}),
          ...(clusterId ? { clusterId, clusterNumber, clusterTitle } : {}),
        },
      },
    };
  }

  private async prepareCreateTestCases(
    workspaceId: string,
    visibleToUserId: string | undefined,
    args: Record<string, unknown>,
  ): Promise<
    { ok: true; proposal: PendingActionProposal } | { ok: false; error: string }
  > {
    const proj = await this.resolveSingleProject(
      workspaceId,
      visibleToUserId,
      args.project,
    );
    if ('error' in proj) return { ok: false, error: proj.error };

    const rawCases = Array.isArray(args.cases) ? args.cases.slice(0, 10) : [];
    if (!rawCases.length) {
      return { ok: false, error: 'Provide 1 to 10 test cases in `cases`.' };
    }

    const normalizedCases: CreateTestCaseDto[] = [];
    for (const item of rawCases) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const title = asString(obj.title, 300);
      if (!title || title.length < 3) continue;
      const rawPri = asString(obj.priority, 20)?.toLowerCase();
      const rawType = asString(obj.type, 30)?.toLowerCase();
      const steps = Array.isArray(obj.steps)
        ? obj.steps
            .slice(0, 30)
            .map((s) => {
              if (!s || typeof s !== 'object') return null;
              const so = s as Record<string, unknown>;
              const action = asString(so.action, 2000);
              if (!action) return null;
              return {
                action,
                expected: asString(so.expected, 2000) ?? '',
              };
            })
            .filter(
              (s): s is { action: string; expected: string } => s !== null,
            )
        : undefined;
      const tags = asStringList(obj.tags, 10, 40);
      normalizedCases.push({
        title,
        priority: (rawPri && VALID_SEVERITIES.has(rawPri)
          ? rawPri
          : 'medium') as CreateTestCaseDto['priority'],
        type: (rawType && VALID_CASE_TYPES.has(rawType)
          ? rawType
          : 'functional') as CreateTestCaseDto['type'],
        status: 'draft',
        ...(asString(obj.preconditions, 5000)
          ? { preconditions: asString(obj.preconditions, 5000) }
          : {}),
        ...(steps?.length ? { steps } : {}),
        ...(tags.length ? { tags } : {}),
      });
    }

    if (!normalizedCases.length) {
      return {
        ok: false,
        error: 'No valid test cases found (need title 3-300 chars).',
      };
    }

    let suiteId: string | null = null;
    let suiteName: string | null = null;
    const rawSuite = asString(args.suite, 120);
    if (rawSuite) {
      const [suite] = await this.db
        .select({ id: suites.id, name: suites.name })
        .from(suites)
        .where(
          and(
            eq(suites.projectId, proj.project.id),
            ilike(suites.name, `%${rawSuite}%`),
          ),
        )
        .limit(1);
      if (suite) {
        suiteId = suite.id;
        suiteName = suite.name;
      }
    }

    return {
      ok: true,
      proposal: {
        tool: 'propose_create_test_cases',
        title: `Create ${normalizedCases.length} draft test case${normalizedCases.length === 1 ? '' : 's'} in ${proj.project.name}`,
        summary: suiteName ? `Target suite: ${suiteName}` : 'No suite (root)',
        payload: {
          projectId: proj.project.id,
          projectName: proj.project.name,
          suiteId,
          suiteName,
          cases: normalizedCases,
        },
      },
    };
  }

  private async prepareTagTestCases(
    workspaceId: string,
    visibleToUserId: string | undefined,
    args: Record<string, unknown>,
  ): Promise<
    { ok: true; proposal: PendingActionProposal } | { ok: false; error: string }
  > {
    const rawCodes = asStringList(args.codes, 20, 40).map((c) =>
      c.replace(/^@/, ''),
    );
    if (!rawCodes.length) {
      return {
        ok: false,
        error: 'Provide at least 1 test case code in `codes`.',
      };
    }
    const addTags = asStringList(args.addTags, 10, 40);
    const removeTags = asStringList(args.removeTags, 10, 40);
    if (!addTags.length && !removeTags.length) {
      return {
        ok: false,
        error: 'Provide at least one tag in `addTags` or `removeTags`.',
      };
    }

    const projs = await this.visibleProjects(
      workspaceId,
      visibleToUserId,
      args.project,
    );
    if (!projs.length) {
      return { ok: false, error: 'No matching visible projects found.' };
    }

    const matched = await this.db
      .select({
        id: testCases.id,
        projectId: testCases.projectId,
        projectName: projects.name,
        code: sql<string>`${projects.key} || ${testCases.number}`,
        title: testCases.title,
      })
      .from(testCases)
      .innerJoin(projects, eq(projects.id, testCases.projectId))
      .where(
        and(
          inArray(
            testCases.projectId,
            projs.map((p) => p.id),
          ),
          isNull(testCases.deletedAt),
          or(
            ...rawCodes.map((code) =>
              ilike(sql`${projects.key} || ${testCases.number}`, code),
            ),
          ),
        ),
      )
      .limit(20);

    if (!matched.length) {
      return {
        ok: false,
        error: `No live test cases matched codes: ${rawCodes.join(', ')}`,
      };
    }

    const firstProjectId = matched[0].projectId;
    const sameProject = matched.filter((r) => r.projectId === firstProjectId);
    const parts: string[] = [];
    if (addTags.length) parts.push(`+${addTags.join(', ')}`);
    if (removeTags.length) parts.push(`-${removeTags.join(', ')}`);

    return {
      ok: true,
      proposal: {
        tool: 'propose_tag_test_cases',
        title: `Update tags on ${sameProject.length} test case${sameProject.length === 1 ? '' : 's'}`,
        summary: parts.join(' · '),
        payload: {
          projectId: firstProjectId,
          projectName: sameProject[0].projectName,
          caseIds: sameProject.map((r) => r.id),
          codes: sameProject.map((r) => r.code),
          caseTitles: sameProject.map((r) => `${r.code}: ${r.title}`),
          addTags,
          removeTags,
        },
      },
    };
  }

  private async prepareUpdateFailureStatus(
    workspaceId: string,
    visibleToUserId: string | undefined,
    args: Record<string, unknown>,
  ): Promise<
    { ok: true; proposal: PendingActionProposal } | { ok: false; error: string }
  > {
    const clusterNumber = Number(args.clusterNumber);
    if (!Number.isFinite(clusterNumber) || clusterNumber <= 0) {
      return { ok: false, error: 'Valid `clusterNumber` is required.' };
    }
    const rawStatus = asString(args.status, 30)?.toLowerCase();
    const rawClass = asString(args.classification, 30)?.toLowerCase();
    const status =
      rawStatus && VALID_FAILURE_STATUSES.has(rawStatus)
        ? (rawStatus as FailureStatus)
        : undefined;
    const classification =
      rawClass && VALID_FAILURE_CLASSES.has(rawClass)
        ? (rawClass as FailureClass)
        : undefined;
    if (!status && !classification) {
      return {
        ok: false,
        error: 'Provide at least one of `status` or `classification`.',
      };
    }

    const projs = await this.visibleProjects(
      workspaceId,
      visibleToUserId,
      args.project,
    );
    if (!projs.length) {
      return { ok: false, error: 'No matching visible projects found.' };
    }

    const [cluster] = await this.db
      .select({
        id: failureClusters.id,
        projectId: failureClusters.projectId,
        projectName: projects.name,
        number: failureClusters.number,
        title: failureClusters.title,
        status: failureClusters.status,
        classification: failureClusters.classification,
      })
      .from(failureClusters)
      .innerJoin(projects, eq(projects.id, failureClusters.projectId))
      .where(
        and(
          inArray(
            failureClusters.projectId,
            projs.map((p) => p.id),
          ),
          eq(failureClusters.number, Math.round(clusterNumber)),
        ),
      )
      .orderBy(desc(failureClusters.lastSeenAt))
      .limit(1);

    if (!cluster) {
      return {
        ok: false,
        error: `Failure cluster #${clusterNumber} not found.`,
      };
    }

    const changes: string[] = [];
    if (status) changes.push(`status: ${cluster.status} -> ${status}`);
    if (classification) {
      changes.push(
        `class: ${cluster.classification ?? 'none'} -> ${classification}`,
      );
    }

    return {
      ok: true,
      proposal: {
        tool: 'propose_update_failure_status',
        title: `Update failure cluster #${cluster.number}`,
        summary: `${cluster.title} (${changes.join(', ')})`,
        payload: {
          projectId: cluster.projectId,
          projectName: cluster.projectName,
          clusterId: cluster.id,
          clusterNumber: cluster.number,
          clusterTitle: cluster.title,
          currentStatus: cluster.status,
          currentClassification: cluster.classification,
          ...(status ? { status } : {}),
          ...(classification ? { classification } : {}),
        },
      },
    };
  }
}
