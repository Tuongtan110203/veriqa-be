import { Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';

export type SupportStatus = 'waiting' | 'active' | 'resolved';
export type SupportReason = 'ai_unanswered' | 'asked_for_human' | 'ai_failed';
type Row = Record<string, unknown>;

/** Assistant conversations that need (or had) a Veriqa admin, and what admins taught the assistant. */
@Injectable()
export class AssistantSupportRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  private async rows<T = Row>(q: SQL, db: Executor = this.db) {
    return (await db.execute(q)).rows as T[];
  }

  /**
   * Asks for an admin. True when it newly waits (not already waiting or with an admin): only then are admins
   * told, so one question does not send ten emails.
   */
  async escalate(
    conversationId: string,
    reason: SupportReason,
    question: string,
  ) {
    const res = await this.db.execute(sql`
      update assistant_conversations set
        support_status = 'waiting', support_reason = ${reason}, support_question = ${question.slice(0, 2000)},
        support_requested_at = now(), support_updated_at = now()
      where id = ${conversationId} and coalesce(support_status, '') not in ('waiting', 'active')`);
    return (res.rowCount ?? 0) > 0;
  }

  /** Something new happened in a conversation an admin follows (moves it up their list). */
  async touch(conversationId: string) {
    await this.db.execute(
      sql`update assistant_conversations set support_updated_at = now() where id = ${conversationId}`,
    );
  }

  /** From now on only people answer here: the conversation is in the "Veriqa experts" side of the chat. */
  async toExperts(conversationId: string) {
    await this.db.execute(
      sql`update assistant_conversations set channel = 'expert' where id = ${conversationId}`,
    );
  }

  async setActive(conversationId: string, adminId: string) {
    await this.db.execute(sql`
      update assistant_conversations set support_status = 'active', channel = 'expert', support_admin_id = ${adminId},
        support_updated_at = now()
      where id = ${conversationId}`);
  }

  async resolve(conversationId: string) {
    await this.db.execute(sql`
      update assistant_conversations set support_status = 'resolved', support_updated_at = now()
      where id = ${conversationId}`);
  }

  async addAgentMessage(
    conversationId: string,
    adminId: string,
    content: string,
  ) {
    const [row] = await this.rows<{ id: string; createdAt: string }>(sql`
      insert into assistant_messages (conversation_id, role, content, author_id)
      values (${conversationId}, 'agent', ${content}, ${adminId})
      returning id, created_at as "createdAt"`);
    await this.db.execute(
      sql`update assistant_conversations set updated_at = now() where id = ${conversationId}`,
    );
    return row;
  }

  /** Emails of the platform admins who can answer (not locked). */
  platformAdmins() {
    return this.rows<{ id: string; email: string; name: string }>(sql`
      select id, email, name from users where is_platform_admin and locked_at is null`);
  }

  /** Waiting, with an admin, and (of those) where the customer wrote last: the admin owes them an answer. */
  async counts() {
    const [row] = await this.rows<{
      waiting: number;
      active: number;
      replied: number;
    }>(sql`
      select count(*) filter (where c.support_status = 'waiting')::int as waiting,
        count(*) filter (where c.support_status = 'active')::int as active,
        count(*) filter (where c.support_status = 'active' and (
          select m.role::text from assistant_messages m where m.conversation_id = c.id
          order by m.created_at desc limit 1) = 'user')::int as replied
      from assistant_conversations c where c.support_status in ('waiting', 'active')`);
    return row ?? { waiting: 0, active: 0, replied: 0 };
  }

  async list(
    status: string,
    q: string,
    page: { page: number; pageSize: number },
  ) {
    const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const base = sql`
      select c.id, c.title, c.support_status as status, c.support_reason as reason, c.support_question as question,
        c.support_requested_at as "requestedAt", c.support_updated_at as "updatedAt",
        c.workspace_id as "workspaceId", w.name as "workspaceName",
        c.user_id as "userId", u.name as "userName", u.email as "userEmail",
        a.name as "adminName",
        (select count(*)::int from assistant_messages m where m.conversation_id = c.id) as messages,
        (select m.content from assistant_messages m where m.conversation_id = c.id order by m.created_at desc limit 1) as "lastMessage",
        (select m.role::text from assistant_messages m where m.conversation_id = c.id order by m.created_at desc limit 1) as "lastRole"
      from assistant_conversations c
      join workspaces w on w.id = c.workspace_id
      join users u on u.id = c.user_id
      left join users a on a.id = c.support_admin_id
      where c.support_status is not null
        and (${status} = '' or c.support_status = ${status})
        and (${q} = '' or c.support_question ilike ${like} or u.email ilike ${like} or w.name ilike ${like})`;
    const [items, total] = await Promise.all([
      this
        .rows(sql`${base} order by case c.support_status when 'waiting' then 0 when 'active' then 1 else 2 end,
        c.support_updated_at desc limit ${page.pageSize} offset ${(page.page - 1) * page.pageSize}`),
      this.rows<{ n: number }>(sql`select count(*)::int as n from (${base}) x`),
    ]);
    return { items, total: total[0]?.n ?? 0 };
  }

  async detail(id: string) {
    const [conv] = await this.rows(sql`
      select c.id, c.title, c.support_status as status, c.support_reason as reason, c.support_question as question,
        c.support_requested_at as "requestedAt", c.support_updated_at as "updatedAt", c.created_at as "createdAt",
        c.workspace_id as "workspaceId", w.name as "workspaceName", w.plan as "workspacePlan",
        c.user_id as "userId", u.name as "userName", u.email as "userEmail",
        c.support_admin_id as "adminId", a.name as "adminName"
      from assistant_conversations c
      join workspaces w on w.id = c.workspace_id
      join users u on u.id = c.user_id
      left join users a on a.id = c.support_admin_id
      where c.id = ${id}`);
    if (!conv) return null;
    const messages = await this.rows(sql`
      select m.id, m.role::text as role, m.content, m.created_at as "createdAt", m.feedback,
        au.name as "authorName"
      from assistant_messages m left join users au on au.id = m.author_id
      where m.conversation_id = ${id} order by m.created_at`);
    return { ...conv, messages };
  }

  async conversationBrief(id: string) {
    const [row] = await this.rows<{
      id: string;
      workspaceId: string;
      userId: string;
      status: string | null;
      question: string | null;
    }>(sql`
      select id, workspace_id as "workspaceId", user_id as "userId", support_status as status,
        support_question as question
      from assistant_conversations where id = ${id}`);
    return row;
  }

  // ── what admins taught the assistant ──

  async learn(a: {
    question: string;
    answer: string;
    embedding: number[] | null;
    conversationId: string | null;
    createdBy: string;
  }) {
    const [row] = await this.rows<{ id: string }>(sql`
      insert into assistant_learned_answers (question, answer, embedding, conversation_id, created_by)
      values (${a.question}, ${a.answer}, ${a.embedding ? JSON.stringify(a.embedding) : null}::jsonb,
        ${a.conversationId}, ${a.createdBy})
      returning id`);
    return row;
  }

  learned(q: string, page: { page: number; pageSize: number }) {
    const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const base = sql`
      select l.id, l.question, l.answer, l.created_at as "createdAt", l.embedding is not null as indexed,
        l.conversation_id as "conversationId", u.email as "createdBy"
      from assistant_learned_answers l left join users u on u.id = l.created_by
      where ${q} = '' or l.question ilike ${like} or l.answer ilike ${like}`;
    return Promise.all([
      this.rows(
        sql`${base} order by l.created_at desc limit ${page.pageSize} offset ${(page.page - 1) * page.pageSize}`,
      ),
      this.rows<{ n: number }>(sql`select count(*)::int as n from (${base}) x`),
    ]).then(([items, total]) => ({ items, total: total[0]?.n ?? 0 }));
  }

  async forget(id: string) {
    const res = await this.db.execute(
      sql`delete from assistant_learned_answers where id = ${id}`,
    );
    return (res.rowCount ?? 0) > 0;
  }
}
