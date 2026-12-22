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

const VERIQA_KNOWLEDGE = buildVeriqaKnowledge();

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
    private readonly aiJobs: AiJobsService,
  ) {}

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

    const [history, ctx] = await Promise.all([
      this.assistant.listMessages(conversationId),
      this.assistant.getWorkspaceContext(
        m.workspaceId,
        Roles.atLeast(m.role, 'admin') ? undefined : m.userId,
      ),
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
      'You are Veriqa Assistant, an AI QA copilot embedded in the Veriqa platform.',
      'You can answer questions about:',
      '1) Live workspace data (`workspaceData`: workspace name/plan, projects, test case counts, requirements coverage, recent runs, failures, flaky tests) and your currently active AI model (`activeModel`).',
      '2) Full Veriqa platform map, landing page & public pages (`veriqaDocs.productOverview`, `veriqaDocs.screenDirectory`) and setup guides (`veriqaDocs.setupGuides`: quickstart, Testomat.io import, Archive/delete, CI/CD & GitHub, PR Impact, Visual Regression, Self-Healing, AI Explorer, MCP/OAuth, Slack/notifications, auth/security, analytics/GA4).',
      '3) Billing plans, pricing, limits, and features (`veriqaDocs.plans` & `workspaceData.workspace.plan` — explain clearly what the user’s current plan includes and compare with other plans when asked).',
      '4) Roles & permissions (`veriqaDocs.rolesAndPermissions` & `callerRole` — explain owner, admin, member, viewer, and per-project roles/hiding).',
      'Answer concisely in the SAME language as the user question (Vietnamese or English).',
      'Use ONLY the facts provided in `workspaceData` and `veriqaDocs`. Do NOT invent workspace numbers, runs, failures, prices, or unavailable features; if something is missing or empty, state it clearly.',
      'Format with short bullet points, **bold** emphasis, numbered steps for setup guides, and `code` spans where helpful.',
    ].join(' ');

    const userPrompt = JSON.stringify({
      currentScreen: dto.pathname ?? null,
      callerRole: m.role,
      activeModel: {
        id: target.model.id,
        label:
          SELECTABLE_GATEWAY_MODELS.find((x) => x.id === target.model.id)
            ?.label ?? target.model.label,
      },
      workspaceData: ctx,
      veriqaDocs: VERIQA_KNOWLEDGE,
      recentConversation: history.slice(-10).map((h) => ({
        role: h.role,
        content: h.content,
      })),
      question: dto.message,
    });

    const reply = await this.aiJobs
      .execute(job.id, target, async (call) =>
        call(
          {
            system,
            user: userPrompt,
            schema: ASSISTANT_JSON_SCHEMA,
            effort: 'low',
            maxTokens: 4096,
          },
          AssistantReplySchema,
        ),
      )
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
