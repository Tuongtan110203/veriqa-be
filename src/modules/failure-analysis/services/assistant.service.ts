import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AiJobsService } from '../../ai/services/ai-jobs.service';
import type { Membership } from '../../workspaces/roles';
import type { AssistantChatDto } from '../dto/failure-analysis.dto';
import { FailureAnalysisErrors } from '../failure-analysis.errors';
import { AssistantRepository } from '../repositories/assistant.repository';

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
      this.assistant.getWorkspaceContext(m.workspaceId),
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
      'You are Veriqa Assistant, an AI QA copilot embedded in the Veriqa workspace.',
      'Answer concisely using ONLY the live workspace data provided below.',
      'If data is missing or empty (e.g., no runs or failures yet), state that clearly rather than inventing numbers.',
      'Format with short bullet points, **bold** emphasis, and `code` spans where helpful.',
    ].join(' ');

    const userPrompt = JSON.stringify({
      currentScreen: dto.pathname ?? null,
      workspaceData: ctx,
      recentConversation: history.slice(-10).map((h) => ({
        role: h.role,
        content: h.content,
      })),
      question: dto.message,
    });

    const reply = await this.aiJobs.execute(job.id, target, async (call) =>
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
    );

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
