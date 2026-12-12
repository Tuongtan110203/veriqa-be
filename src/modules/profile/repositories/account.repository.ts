import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';

export type OwnedWorkspace = { id: string; name: string; others: number };

@Injectable()
export class AccountRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async passwordHash(userId: string) {
    const res = await this.db.execute(
      sql`select password_hash from users where id = ${userId}`,
    );
    return (res.rows[0]?.password_hash ?? null) as string | null;
  }

  async ownedWorkspaces(userId: string): Promise<OwnedWorkspace[]> {
    const res = await this.db.execute(sql`
      select w.id, w.name,
        (select count(*)::int from workspace_members o where o.workspace_id = w.id and o.user_id <> ${userId}) as others
      from workspaces w
      join workspace_members m on m.workspace_id = w.id and m.user_id = ${userId} and m.role = 'owner'
      order by w.name`);
    return res.rows as OwnedWorkspace[];
  }

  async deleteWorkspaces(ids: string[], db: Executor = this.db) {
    for (const id of ids)
      await db.execute(sql`delete from workspaces where id = ${id}`);
  }

  async deleteUser(userId: string, db: Executor = this.db) {
    // codes and links are kept by address, not by user: the next person to use it starts clean
    await db.execute(
      sql`delete from verification_tokens where identifier in (select email from users where id = ${userId})`,
    );
    await db.execute(
      sql`delete from workspace_invitations where email in (select email from users where id = ${userId})`,
    );
    await db.execute(sql`delete from users where id = ${userId}`);
  }

  /** Everything this person wrote or that is about them; not the team's shared test data. */
  async personalData(userId: string) {
    const rows = async (query: ReturnType<typeof sql>) =>
      (await this.db.execute(query)).rows;
    const [profile] = await rows(
      sql`select id, email, name, locale, timezone, theme, created_at, email_verified_at from users where id = ${userId}`,
    );
    return {
      profile,
      workspaces: await rows(
        sql`select w.name, m.role, m.joined_at from workspace_members m join workspaces w on w.id = m.workspace_id where m.user_id = ${userId}`,
      ),
      bugsReported: await rows(
        sql`select p.key || '-BUG-' || b.number as code, b.title, b.description, b.status, b.created_at from bugs b join projects p on p.id = b.project_id where b.reporter_id = ${userId} order by b.created_at`,
      ),
      bugComments: await rows(
        sql`select body, created_at from bug_comments where author_id = ${userId} order by created_at`,
      ),
      testComments: await rows(
        sql`select body, created_at from result_comments where author_id = ${userId} order by created_at`,
      ),
      assistantMessages: await rows(
        sql`select c.title as conversation, m.role, m.content, m.created_at from assistant_messages m join assistant_conversations c on c.id = m.conversation_id where c.user_id = ${userId} order by m.created_at`,
      ),
      notifications: await rows(
        sql`select title, body, created_at, read_at from notifications where user_id = ${userId} order by created_at`,
      ),
      notificationPreferences: await rows(
        sql`select workspace_id, event, channel, enabled from notification_preferences where user_id = ${userId}`,
      ),
      signedInSessions: await rows(
        sql`select expires from sessions where user_id = ${userId}`,
      ),
    };
  }
}
