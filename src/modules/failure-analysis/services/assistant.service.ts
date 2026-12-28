import { AssistantSupportService } from './assistant-support.service';
import { AppException } from '../../../common/app.exception';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { WithMeta } from '../../../common/http/api-response';
import { SELECTABLE_GATEWAY_MODELS } from '../../ai/catalog';
import { LlmError } from '../../ai/llm-client';
import { AiJobsService } from '../../ai/services/ai-jobs.service';
import { type Membership, Roles } from '../../workspaces/roles';
import type {
  AssistantChannel,
  AssistantChatDto,
  ListFeedbackQuery,
} from '../dto/failure-analysis.dto';
import { buildVeriqaKnowledge } from '../assistant-knowledge';
import { FailureAnalysisErrors } from '../failure-analysis.errors';
import { AssistantRepository } from '../repositories/assistant.repository';

import {
  ASSISTANT_ACTION_TOOLS,
  AssistantActionsService,
  isActionTool,
  type PendingActionProposal,
} from './assistant-actions.service';
import {
  getEmbeddingConfig,
  AssistantRagService,
} from './assistant-rag.service';
import {
  ASSISTANT_TOOLS,
  AssistantToolsService,
} from './assistant-tools.service';

const VERIQA_KNOWLEDGE = buildVeriqaKnowledge();
const MAX_TOOL_ROUNDS = 3;

const AgentStepSchema = z.object({
  action: z.enum(['call_tool', 'answer']).optional(),
  tool: z.string().optional(),
  args: z.record(z.string(), z.unknown()).optional(),
  answer: z.string().optional(),
  followUps: z.array(z.string().min(1)).max(4).optional(),
  /** the facts needed are not available: a Veriqa admin is asked to answer */
  unanswered: z.boolean().optional(),
});

const AGENT_STEP_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['action'],
  properties: {
    action: { type: 'string', enum: ['call_tool', 'answer'] },
    tool: { type: 'string' },
    args: { type: 'object' },
    answer: { type: 'string' },
    followUps: { type: 'array', items: { type: 'string' } },
    unanswered: { type: 'boolean' },
  },
};

const AssistantReplySchema = z.object({
  answer: z.string().min(1),
  followUps: z.array(z.string().min(1)).max(4).optional(),
  /** the facts needed are not available: a Veriqa admin is asked to answer */
  unanswered: z.boolean().optional(),
});

const ASSISTANT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['answer'],
  properties: {
    answer: { type: 'string' },
    followUps: { type: 'array', items: { type: 'string' } },
    unanswered: { type: 'boolean' },
  },
};

/**
 * The AI could not answer, but the question was kept and a Veriqa admin asked: the error carries the
 * conversation, so the chat stays on it and shows the admin's answer when it comes.
 */
function withConversation(e: unknown, conversationId: string): unknown {
  if (!(e instanceof AppException)) return e;
  const body = e.getResponse() as { code: string; message: string };
  return new AppException(e.getStatus(), body.code, body.message, {
    conversationId,
    support: 'waiting',
  });
}

@Injectable()
export class AssistantService {
  constructor(
    private readonly assistant: AssistantRepository,
    private readonly tools: AssistantToolsService,
    private readonly actions: AssistantActionsService,
    private readonly support: AssistantSupportService,
    private readonly rag: AssistantRagService,
    private readonly aiJobs: AiJobsService,
  ) {}

  /** Admin action: incrementally re-embed Veriqa docs into `assistant_doc_chunks`. */
  reindexDocs() {
    return this.rag.reindex();
  }

  /** Executes a pending server-stored action proposal after explicit user approval. */
  confirmAction(m: Membership, actionId: string) {
    return this.actions.confirm(m, actionId);
  }

  /** Marks a pending action proposal as cancelled without touching project data. */
  cancelAction(m: Membership, actionId: string) {
    return this.actions.cancel(m, actionId);
  }

  listConversations(m: Membership, channel?: AssistantChannel) {
    return this.assistant.listConversations(m.workspaceId, m.userId, channel);
  }

  async getConversation(m: Membership, conversationId: string) {
    const conv = await this.assistant.findConversation(
      m.workspaceId,
      m.userId,
      conversationId,
    );
    if (!conv) throw FailureAnalysisErrors.conversationNotFound();
    const [messages, actions] = await Promise.all([
      this.assistant.listMessages(conv.id),
      this.actions.listByConversation(m.workspaceId, m.userId, conv.id),
    ]);
    return { conversation: conv, messages, actions };
  }

  /** The person wants a Veriqa expert: the conversation goes to them (the latest question is what they see first). */
  async askHuman(m: Membership, conversationId: string) {
    const conv = await this.assistant.findConversation(
      m.workspaceId,
      m.userId,
      conversationId,
    );
    if (!conv) throw FailureAnalysisErrors.conversationNotFound();
    const messages = await this.assistant.listMessages(conv.id);
    const question =
      [...messages].reverse().find((x) => x.role === 'user')?.content ??
      conv.title ??
      '';
    await this.support.handToExperts(
      { id: conv.id, workspaceId: conv.workspaceId, userId: conv.userId },
      question,
    );
    return this.getConversation(m, conversationId);
  }

  /** The caller deletes one of their own conversations; a conversation of someone else is "not found". */
  async deleteConversation(m: Membership, conversationId: string) {
    const conv = await this.assistant.findConversation(
      m.workspaceId,
      m.userId,
      conversationId,
    );
    if (!conv) throw FailureAnalysisErrors.conversationNotFound();
    await this.assistant.deleteConversation(conv.id);
    return { deleted: true };
  }

  async feedback(
    m: Membership,
    messageId: string,
    rating: 'up' | 'down' | null,
    reason?: string | null,
    note?: string | null,
  ) {
    const found = await this.assistant.setFeedback(
      m.workspaceId,
      m.userId,
      messageId,
      rating === 'up' ? 1 : rating === 'down' ? -1 : null,
      reason,
      note,
    );
    if (!found) throw FailureAnalysisErrors.messageNotFound();
    return {
      id: messageId,
      rating,
      reason: rating === 'down' ? (reason ?? null) : null,
      note: rating === 'down' ? note?.trim() || null : null,
    };
  }

  /** Admin insights: feedback rate, 30-day trend, action adoption, and RAG status. */
  async feedbackSummary(m: Membership) {
    const summary = await this.assistant.feedbackSummary(m.workspaceId);
    const { model } = getEmbeddingConfig();
    return {
      ...summary,
      ragModel: model,
    };
  }

  /** For admins: which answers people found helpful or not. */
  async listFeedback(m: Membership, q: ListFeedbackQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 10;
    const { items, total, counts } = await this.assistant.listFeedback(
      m.workspaceId,
      {
        feedback: q.rating === 'up' ? 1 : q.rating === 'down' ? -1 : undefined,
        page,
        pageSize,
      },
    );
    return new WithMeta(items, { page, pageSize, total, ...counts });
  }

  async chat(m: Membership, dto: AssistantChatDto) {
    let conversationId = dto.conversationId;
    // an existing conversation stays with whoever it is with
    let channel: string = dto.channel ?? 'ai';
    if (conversationId) {
      const conv = await this.assistant.findConversation(
        m.workspaceId,
        m.userId,
        conversationId,
      );
      if (!conv) throw FailureAnalysisErrors.conversationNotFound();
      channel = conv.channel;
    } else {
      const created = await this.assistant.createConversation(
        m.workspaceId,
        m.userId,
        dto.message.slice(0, 80),
        dto.channel,
      );
      conversationId = created.id;
    }

    const conv = {
      id: conversationId,
      workspaceId: m.workspaceId,
      userId: m.userId,
    };
    const userMsg = await this.assistant.addMessage(
      conversationId,
      'user',
      dto.message,
    );

    // with the Veriqa experts: people answer, the AI is not asked
    if (channel === 'expert') {
      const status = await this.support.heard(conv, dto.message);
      return {
        conversationId,
        userMessage: userMsg,
        assistantMessage: null,
        proposedActions: [],
        followUps: [],
        support: { status },
      };
    }

    const [history, ctx, relevantDocs] = await Promise.all([
      this.assistant.listMessages(conversationId),
      this.assistant.getWorkspaceContext(
        m.workspaceId,
        Roles.atLeast(m.role, 'admin') ? undefined : m.userId,
      ),
      this.rag.search(dto.message, 4),
    ]);

    // no AI (not set up, or the month's budget is used): a Veriqa admin answers instead
    const { job, target } = await this.aiJobs
      .begin({
        workspaceId: m.workspaceId,
        projectId: null,
        userId: m.userId,
        kind: 'assistant',
        tier: 'default',
        input: { conversationId, pathname: dto.pathname ?? null },
      })
      .catch(async (e: unknown) => {
        await this.support
          .escalate(conv, 'ai_failed', dto.message)
          .catch(() => undefined);
        throw withConversation(e, conversationId);
      });

    const system = [
      'You are Veriqa Assistant, an AI QA copilot embedded in the Veriqa platform with read-only database tools, semantic docs search, and confirmation-gated action tools.',
      'You can answer questions about:',
      '1) Live workspace data (`workspaceData` and tool results) and your currently active AI model (`activeModel`).',
      '2) Veriqa docs, screen directory, and setup guides (`relevantDocs` contains the top semantically matched chunks for the user question; call `search_docs` if you need more docs or details).',
      '3) Billing plans, pricing, limits, and features (`plans`, `aiTurnWeights`, & `workspaceData.workspace.plan`).',
      '4) Roles & permissions (`rolesSummary` & `callerRole`).',
      'You have read-only tools AND `propose_*` action tools listed in `availableTools`.',
      'Whenever a user asks to fetch specific details not in `workspaceData` or `relevantDocs`, call a read-only tool with `{"action":"call_tool","tool":"<name>","args":{...}}`.',
      'Whenever a user explicitly asks you to perform a change (create a bug, create draft test cases, add/remove tags on test cases, or update a failure cluster status/classification), call the matching `propose_*` tool (gather real IDs/details first if needed). `propose_*` tools NEVER execute immediately — they generate a confirmation card for the user. Never claim a proposed action is already executed; tell the user to review the card below and click Confirm.',
      'When you have enough data (or after queuing proposals, or for general docs/how-to/greeting questions), respond with `{"action":"answer","answer":"...","followUps":["..."]}`.',
      'Answer concisely in the SAME language as the user question (Vietnamese or English).',
      'Use ONLY facts from `workspaceData`, `toolResults`, `relevantDocs`, `plans`, `rolesSummary`, and `productSummary`. Do NOT invent workspace numbers, runs, failures, prices, or unavailable features.',
      'Format `answer` with short bullet points, **bold** emphasis, numbered steps for setup guides, and `code` spans where helpful.',
      'If answering needs facts you do not have in any of those sources (a company policy, a refund or contract question, an unreleased feature, the cause of a problem only the Veriqa team can see), do NOT guess: say in one or two sentences that you have asked the Veriqa experts and that their reply will appear under the "Veriqa experts" tab of this chat, and set `"unanswered": true`. Greetings, how-to questions and anything you can answer from the sources are never unanswered.',
    ].join(' ');

    const basePayload = {
      currentScreen: dto.pathname ?? null,
      callerRole: m.role,
      activeModel: {
        id: target.model.id,
        label:
          SELECTABLE_GATEWAY_MODELS.find((x) => x.id === target.model.id)
            ?.label ?? target.model.label,
      },
      productSummary: {
        name: VERIQA_KNOWLEDGE.productOverview.name,
        tagline: VERIQA_KNOWLEDGE.productOverview.tagline,
        positioning: VERIQA_KNOWLEDGE.productOverview.positioning,
      },
      plans: VERIQA_KNOWLEDGE.plans,
      aiTurnWeights: VERIQA_KNOWLEDGE.aiTurnWeights,
      rolesSummary: VERIQA_KNOWLEDGE.rolesAndPermissions,
      relevantDocs: relevantDocs.map((d) => ({
        source: d.source,
        title: d.title,
        score: d.score,
        content: d.content,
      })),
      workspaceData: ctx,
      availableTools: [...ASSISTANT_TOOLS, ...ASSISTANT_ACTION_TOOLS],
      recentConversation: history.slice(-10).map((h) => ({
        role: h.role,
        content: h.content,
      })),
      question: dto.message,
    };

    const queuedProposals: PendingActionProposal[] = [];

    const reply = await this.aiJobs
      .execute(job.id, target, async (call) => {
        const toolResults: {
          tool: string;
          args: Record<string, unknown>;
          result: unknown;
        }[] = [];

        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
          const step = await call(
            {
              system,
              user: JSON.stringify({
                ...basePayload,
                ...(toolResults.length ? { toolResults } : {}),
              }),
              schema: AGENT_STEP_JSON_SCHEMA,
              effort: 'low',
              maxTokens: 4096,
            },
            AgentStepSchema,
          );

          if (step.action === 'call_tool' && step.tool) {
            const safeArgs = step.args ?? {};
            if (isActionTool(step.tool)) {
              const prepared = await this.actions.prepareProposal(
                m,
                step.tool,
                safeArgs,
              );
              if (prepared.ok) {
                const dup = queuedProposals.some(
                  (p) =>
                    p.tool === prepared.proposal.tool &&
                    p.summary === prepared.proposal.summary,
                );
                if (!dup && queuedProposals.length < 5) {
                  queuedProposals.push(prepared.proposal);
                }
                toolResults.push({
                  tool: step.tool,
                  args: safeArgs,
                  result: {
                    status: 'proposal_ready_for_user_confirmation',
                    title: prepared.proposal.title,
                    summary: prepared.proposal.summary,
                    note: 'NOT executed yet. Ask the user to review the confirmation card below and click Confirm.',
                  },
                });
              } else {
                toolResults.push({
                  tool: step.tool,
                  args: safeArgs,
                  result: { error: prepared.error },
                });
              }
            } else {
              const result = await this.tools.execute(m, step.tool, safeArgs);
              toolResults.push({ tool: step.tool, args: safeArgs, result });
            }
            continue;
          }

          if (step.answer?.trim()) {
            return {
              answer: step.answer.trim(),
              followUps: step.followUps,
              unanswered: step.unanswered,
            };
          }
          break;
        }

        // Final synthesis turn if all tool rounds were used.
        return call(
          {
            system: `${system} You MUST return {"action":"answer","answer":"...","followUps":[...]} now using the gathered toolResults.`,
            user: JSON.stringify({ ...basePayload, toolResults }),
            schema: ASSISTANT_JSON_SCHEMA,
            effort: 'low',
            maxTokens: 4096,
          },
          AssistantReplySchema,
        );
      })
      .catch(async (e: unknown) => {
        // the person still gets an answer: from a Veriqa admin
        await this.support
          .escalate(conv, 'ai_failed', dto.message)
          .catch(() => undefined);
        throw withConversation(
          e instanceof LlmError
            ? FailureAnalysisErrors.assistantFailed(e.message)
            : e,
          conversationId,
        );
      });

    const escalated = reply.unanswered
      ? await this.support
          .escalate(conv, 'ai_unanswered', dto.message)
          .then(() => true)
      : false;

    const assistantMsg = await this.assistant.addMessage(
      conversationId,
      'assistant',
      reply.answer,
      job.id,
    );

    const proposedActions = await this.actions.persistProposals(
      m.workspaceId,
      conversationId,
      assistantMsg.id,
      m.userId,
      queuedProposals,
    );

    return {
      conversationId,
      userMessage: userMsg,
      assistantMessage: assistantMsg,
      proposedActions,
      followUps: reply.followUps ?? [],
      support: escalated ? { status: 'waiting' as const } : null,
    };
  }
}
