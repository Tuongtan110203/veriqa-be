import { Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { type Database, InjectDb } from '../../../db/database.module';

export interface AnnouncementRow {
  id: string;
  title: string;
  body: string;
  tone: 'info' | 'warning' | 'success';
  linkUrl: string | null;
  linkLabel: string | null;
  workspaceId: string | null;
  workspaceName: string | null;
  startsAt: string;
  endsAt: string | null;
  createdAt: string;
  createdBy: string | null;
}

const COLUMNS = sql`a.id, a.title, a.body, a.tone, a.link_url as "linkUrl", a.link_label as "linkLabel",
  a.workspace_id as "workspaceId", w.name as "workspaceName", a.starts_at as "startsAt", a.ends_at as "endsAt",
  a.created_at as "createdAt", u.email as "createdBy"`;

/** Messages the Veriqa team shows inside the product. */
@Injectable()
export class AnnouncementsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  private async rows<T>(q: SQL) {
    return (await this.db.execute(q)).rows as T[];
  }

  /** Showing now to this person: for everyone, or for a workspace they belong to. */
  live(userId: string) {
    return this.rows<AnnouncementRow>(sql`
      select ${COLUMNS} from announcements a
      left join workspaces w on w.id = a.workspace_id left join users u on u.id = a.created_by
      where a.starts_at <= now() and (a.ends_at is null or a.ends_at > now())
        and (a.workspace_id is null or a.workspace_id in (
          select workspace_id from workspace_members where user_id = ${userId}))
      order by a.starts_at desc limit 5`);
  }

  async list(p: { page: number; pageSize: number }) {
    const [items, total] = await Promise.all([
      this.rows<AnnouncementRow>(sql`
        select ${COLUMNS} from announcements a
        left join workspaces w on w.id = a.workspace_id left join users u on u.id = a.created_by
        order by (a.ends_at is null or a.ends_at > now()) desc, a.starts_at desc
        limit ${p.pageSize} offset ${(p.page - 1) * p.pageSize}`),
      this.rows<{ n: number }>(
        sql`select count(*)::int as n from announcements`,
      ),
    ]);
    return { items, total: total[0]?.n ?? 0 };
  }

  async byId(id: string) {
    const [row] = await this.rows<AnnouncementRow>(sql`
      select ${COLUMNS} from announcements a
      left join workspaces w on w.id = a.workspace_id left join users u on u.id = a.created_by
      where a.id = ${id}`);
    return row;
  }

  async create(a: {
    title: string;
    body: string;
    tone: string;
    linkUrl: string | null;
    linkLabel: string | null;
    workspaceId: string | null;
    startsAt: string | null;
    endsAt: string | null;
    createdBy: string;
  }) {
    const [row] = await this.rows<{ id: string }>(sql`
      insert into announcements (title, body, tone, link_url, link_label, workspace_id, starts_at, ends_at, created_by)
      values (${a.title}, ${a.body}, ${a.tone}, ${a.linkUrl}, ${a.linkLabel}, ${a.workspaceId},
        coalesce(${a.startsAt}::timestamptz, now()), ${a.endsAt}, ${a.createdBy})
      returning id`);
    return row.id;
  }

  /** Ends it now (it stays listed in the admin site). */
  async end(id: string) {
    await this.db.execute(
      sql`update announcements set ends_at = now() where id = ${id} and (ends_at is null or ends_at > now())`,
    );
  }

  async remove(id: string) {
    await this.db.execute(sql`delete from announcements where id = ${id}`);
  }
}
