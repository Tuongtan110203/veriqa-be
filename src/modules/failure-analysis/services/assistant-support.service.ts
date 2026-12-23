import { Inject, Injectable, Logger } from '@nestjs/common';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import { Mailer } from '../../mail/mailer';
import { MailTemplates } from '../../mail/mail-templates';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { FailureAnalysisErrors } from '../failure-analysis.errors';
import {
  AssistantSupportRepository,
  type SupportReason,
} from '../repositories/assistant-support.repository';
import { AssistantRagService, fetchEmbeddings } from './assistant-rag.service';

const REASON_TEXT: Record<SupportReason, string> = {
  ai_unanswered: 'the assistant could not answer',
  asked_for_human: 'asked for a person',
  ai_failed: 'the assistant failed',
};

/**
 * People help where the assistant cannot: a conversation waits for a Veriqa platform admin (emailed), who joins
 * it from the admin site, answers in person and may teach the assistant the answer; the AI is quiet while an
 * admin is in the conversation and takes over again when it is handed back.
 */
@Injectable()
export class AssistantSupportService {
  private readonly log = new Logger('AssistantSupport');

  constructor(
    private readonly repo: AssistantSupportRepository,
    private readonly rag: AssistantRagService,
    private readonly mailer: Mailer,
    private readonly notifications: NotificationsService,
    @Inject(authConfig.KEY) private readonly cfg: AuthConfig,
  ) {}

  /** Asks for a person; admins are emailed only when it newly waits. Never fails the caller. */
  async escalate(
    conv: { id: string; workspaceId: string; userId: string },
    reason: SupportReason,
    question: string,
  ) {
    const fresh = await this.repo.escalate(conv.id, reason, question);
    if (fresh)
      void this.tellAdmins(conv.id, reason, question).catch((e: unknown) =>
        this.log.warn(`Admins not emailed about ${conv.id}: ${String(e)}`),
      );
    return fresh;
  }

  private async tellAdmins(
    id: string,
    reason: SupportReason,
    question: string,
  ) {
    const [admins, conv] = await Promise.all([
      this.repo.platformAdmins(),
      this.repo.detail(id),
    ]);
    if (!conv) return;
    const c = conv as {
      userName?: string;
      userEmail?: string;
      workspaceName?: string;
    };
    for (const a of admins)
      await this.mailer
        .send(
          MailTemplates.supportRequest({
            to: a.email,
            who: c.userName || c.userEmail || 'A customer',
            workspace: c.workspaceName ?? '',
            reason: REASON_TEXT[reason],
            question,
            url: `${this.cfg.adminUrl}/admin/support/${id}`,
            appUrl: this.cfg.appUrl,
          }),
        )
        .catch((e: unknown) =>
          this.log.warn(`Not emailed to ${a.email}: ${String(e)}`),
        );
  }

  /** The person wrote while an admin is in the conversation: the AI stays quiet, the admin's list moves. */
  async heard(conversationId: string) {
    await this.repo.touch(conversationId);
  }

  list(status: string, q: string, page: { page: number; pageSize: number }) {
    return this.repo.list(status, q, page);
  }

  async counts() {
    const rows = await this.repo.counts();
    const n = (s: string) => rows.find((r) => r.status === s)?.n ?? 0;
    return { waiting: n('waiting'), active: n('active') };
  }

  async detail(id: string) {
    const d = await this.repo.detail(id);
    if (!d) throw FailureAnalysisErrors.conversationNotFound();
    return d;
  }

  /**
   * An admin answers in the conversation (and joins it: the AI stops answering). The person is notified. With
   * `teach`, the question and this answer are kept for the assistant to find next time.
   */
  async reply(
    admin: { id: string; name: string },
    id: string,
    message: string,
    teach?: { question?: string } | null,
  ) {
    const conv = await this.repo.conversationBrief(id);
    if (!conv) throw FailureAnalysisErrors.conversationNotFound();
    await this.repo.addAgentMessage(id, admin.id, message);
    await this.repo.setActive(id, admin.id);
    await this.notifications.send({
      workspaceId: conv.workspaceId,
      to: [conv.userId],
      event: 'ai_finished',
      kind: 'ai',
      title: 'Veriqa support answered your question',
      body: message.slice(0, 160),
      href: `/dashboard?assistant=${id}`,
    });
    if (teach) {
      const question = (teach.question || conv.question || '').trim();
      if (question) await this.learn(admin.id, question, message, id);
    }
    return this.detail(id);
  }

  /** The admin leaves: the assistant answers again. */
  async resolve(id: string) {
    const conv = await this.repo.conversationBrief(id);
    if (!conv) throw FailureAnalysisErrors.conversationNotFound();
    await this.repo.resolve(id);
    return this.detail(id);
  }

  /** Kept for the assistant's search; without the embedding API it is still found by its words. */
  async learn(
    adminId: string,
    question: string,
    answer: string,
    conversationId: string | null,
  ) {
    let embedding: number[] | null = null;
    try {
      [embedding] = await fetchEmbeddings([`${question}\n\n${answer}`]);
    } catch (e) {
      this.log.warn(`Learned answer kept without embedding: ${String(e)}`);
    }
    const row = await this.repo.learn({
      question,
      answer,
      embedding,
      conversationId,
      createdBy: adminId,
    });
    this.rag.invalidateCache();
    return row;
  }

  learned(q: string, page: { page: number; pageSize: number }) {
    return this.repo.learned(q, page);
  }

  async forget(id: string) {
    if (!(await this.repo.forget(id)))
      throw FailureAnalysisErrors.conversationNotFound();
    this.rag.invalidateCache();
  }
}
