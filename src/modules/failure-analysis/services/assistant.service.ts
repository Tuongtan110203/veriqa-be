import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { WithMeta } from '../../../common/http/api-response';
import { SELECTABLE_GATEWAY_MODELS } from '../../ai/catalog';
import { LlmError } from '../../ai/llm-client';
import { AiJobsService } from '../../ai/services/ai-jobs.service';
import { type Membership, Roles } from '../../workspaces/roles';
import type {
  AssistantChatDto,
  ListFeedbackQuery,
} from '../dto/failure-analysis.dto';
import { buildVeriqaKnowledge } from '../assistant-knowledge';
import { FailureAnalysisErrors } from '../failure-analysis.errors';
import { AssistantRepository } from '../repositories/assistant.repository';

import { AssistantRagService } from './assistant-rag.service';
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
  },
};

const AssistantReplySchema = z.object({
  answer: z.string().min(1),
  followUps: z.array(z.string().min(1)).max(4).optional(),
});

const ASSISTANT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['answer'],
  properties: {
    answer: { type: 'string' },
    followUps: { type: 'array', items: { type: 'string' } },
  },
};

@Injectable()
export class AssistantService {
  constructor(
    private readonly assistant: AssistantRepository,
    private readonly tools: AssistantToolsService,
    private readonly rag: AssistantRagService,
    private readonly aiJobs: AiJobsService,
  ) {}

  /** Admin action: incrementally re-embed Veriqa docs into `assistant_doc_chunks`. */
  reindexDocs() {
    return this.rag.reindex();
  }

  listConversations(m: Membership) {
    return this.assistant.listConversations(m.workspaceId, m.userId);
  }

  async getConversation(m: Membership, conversationId: string) {
    const conv = await this.assistant.findConversation(
      m.workspaceId,
      m.userId,
      conversationId,
    );
    if (!conv) throw FailureAnalysisErrors.conversationNotFound();
    const messages = await this.assistant.listMessages(conv.id);
    return { conversation: conv, messages };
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
  ) {
    const found = await this.assistant.setFeedback(
      m.workspaceId,
      m.userId,
      messageId,
      rating === 'up' ? 1 : rating === 'down' ? -1 : null,
    );
    if (!found) throw FailureAnalysisErrors.messageNotFound();
    return { id: messageId, rating };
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
    if (conversationId) {
      const conv = await this.assistant.findConversation(
        m.workspaceId,
        m.userId,
        conversationId,
      );
      if (!conv) throw FailureAnalysisErrors.conversationNotFound();
    } else {
      const created = await this.assistant.createConversation(
        m.workspaceId,
        m.userId,
        dto.message.slice(0, 80),
      );
      conversationId = created.id;
    }

    const userMsg = await this.assistant.addMessage(
      conversationId,
      'user',
      dto.message,
    );

    const [history, ctx, relevantDocs] = await Promise.all([
      this.assistant.listMessages(conversationId),
      this.assistant.getWorkspaceContext(
        m.workspaceId,
        Roles.atLeast(m.role, 'admin') ? undefined : m.userId,
      ),
      this.rag.search(dto.message, 4),
    ]);

    const { job, target } = await this.aiJobs.begin({
      workspaceId: m.workspaceId,
      projectId: null,
      userId: m.userId,
      kind: 'assistant',
      tier: 'default',
      input: { conversationId, pathname: dto.pathname ?? null },
    });

    const system = [
      'You are Veriqa Assistant, an AI QA copilot embedded in the Veriqa platform with read-only database and documentation search tools.',
      'You can answer questions about:',
      '1) Live workspace data (`workspaceData` and tool results) and your currently active AI model (`activeModel`).',
      '2) Veriqa docs, screen directory, and setup guides (`relevantDocs` contains the top semantically matched chunks for the user question; call `search_docs` if you need more docs or details).',
      '3) Billing plans, pricing, limits, and features (`plans`, `aiTurnWeights`, & `workspaceData.workspace.plan`).',
      '4) Roles & permissions (`rolesSummary` & `callerRole`).',
      'You have read-only tools listed in `availableTools`. Whenever a user asks for specific details not already in `workspaceData` or `relevantDocs` (such as live billing/storage usage, specific test cases or steps, run failure details, requirements list, archived cases, or deeper setup documentation), respond with `{"action":"call_tool","tool":"<name>","args":{...}}` to fetch real data first.',
      'When you have enough data (or for general docs/how-to/greeting questions), respond with `{"action":"answer","answer":"...","followUps":["..."]}`.',
      'Answer concisely in the SAME language as the user question (Vietnamese or English).',
      'Use ONLY facts from `workspaceData`, `toolResults`, `relevantDocs`, `plans`, `rolesSummary`, and `productSummary`. Do NOT invent workspace numbers, runs, failures, prices, or unavailable features.',
      'Format `answer` with short bullet points, **bold** emphasis, numbered steps for setup guides, and `code` spans where helpful.',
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
      availableTools: ASSISTANT_TOOLS,
      recentConversation: history.slice(-10).map((h) => ({
        role: h.role,
        content: h.content,
      })),
      question: dto.message,
    };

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
            const result = await this.tools.execute(m, step.tool, safeArgs);
            toolResults.push({ tool: step.tool, args: safeArgs, result });
            continue;
          }

          if (step.answer?.trim()) {
            return {
              answer: step.answer.trim(),
              followUps: step.followUps,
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
      .catch((e: unknown) => {
        throw e instanceof LlmError
          ? FailureAnalysisErrors.assistantFailed(e.message)
          : e;
      });

    const assistantMsg = await this.assistant.addMessage(
      conversationId,
      'assistant',
      reply.answer,
      job.id,
    );

    return {
      conversationId,
      userMessage: userMsg,
      assistantMessage: assistantMsg,
      followUps: reply.followUps ?? [],
    };
  }
}
