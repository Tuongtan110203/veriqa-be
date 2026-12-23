import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { type Database, InjectDb } from '../../../db/database.module';

export type ActivityEntry = {
  workspaceId: string | null;
  actorType: 'user' | 'api_token' | 'anonymous';
  actorUserId: string | null;
  apiTokenId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Record<string, unknown>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CACHE_MS = 10 * 60_000;
const uuidOrNull = (v: string | null) => (v && UUID.test(v) ? v : null);

/** Writes the activity log (audit_log), and finds which workspace a project or a request belongs to. */
@Injectable()
export class ActivityRepository {
  private readonly projects = new Map<
    string,
    { workspaceId: string | null; until: number }
  >();
  private readonly names = new Map<
    string,
    { name: string | null; until: number }
  >();

  constructor(@InjectDb() private readonly db: Database) {}

  /**
   * One line. The workspace, user or token may have been deleted by this very request: the line is kept and
   * only loses the link (the names are in metadata).
   */
  async insert(e: ActivityEntry) {
    const ws = uuidOrNull(e.workspaceId);
    const actor = uuidOrNull(e.actorUserId);
    const token = uuidOrNull(e.apiTokenId);
    await this.db.execute(sql`
      insert into audit_log (workspace_id, actor_type, actor_user_id, api_token_id, action, entity_type, entity_id, metadata)
      values (
        (select id from workspaces where id = ${ws}::uuid),
        ${e.actorType}::actor_type,
        (select id from users where id = ${actor}::uuid),
        (select id from api_tokens where id = ${token}::uuid),
        ${e.action}, ${e.entityType}, ${e.entityId}, ${JSON.stringify(e.metadata)}::jsonb
      )`);
  }

  /** Removes log lines older than `days`, a batch at a time so the table is never locked for long. */
  async pruneLines(days: number) {
    let total = 0;
    for (let i = 0; i < 100; i++) {
      const res = await this.db.execute(sql`
        delete from audit_log where id in (
          select id from audit_log where created_at < now() - (${days} || ' days')::interval limit 5000)`);
      const n = res.rowCount ?? 0;
      total += n;
      if (n < 5000) break;
    }
    return total;
  }

  async pruneSessions() {
    const res = await this.db.execute(
      sql`delete from sessions where expires < now()`,
    );
    return res.rowCount ?? 0;
  }

  /** The workspace of a project (cached a while; a deleted project has none). */
  async workspaceOfProject(projectId: string): Promise<string | null> {
    if (!UUID.test(projectId)) return null;
    const hit = this.projects.get(projectId);
    if (hit && hit.until > Date.now()) return hit.workspaceId;
    const res = await this.db.execute(
      sql`select workspace_id from projects where id = ${projectId}`,
    );
    const workspaceId =
      (res.rows[0]?.workspace_id as string | undefined) ?? null;
    this.projects.set(projectId, { workspaceId, until: Date.now() + CACHE_MS });
    return workspaceId;
  }

  /** The name an earlier line gave this thing: a delete answers with nothing, so it borrows it. */
  async lastLabel(
    entityType: string,
    entityId: string,
  ): Promise<string | null> {
    const res = await this.db.execute(sql`
      select metadata->>'label' as label from audit_log
      where entity_type = ${entityType} and entity_id = ${entityId} and metadata->>'label' is not null
      order by id desc limit 1`);
    return (res.rows[0]?.label as string | undefined) ?? null;
  }

  /** Kept in the line so it still reads well after the workspace is gone. */
  async workspaceName(workspaceId: string): Promise<string | null> {
    if (!UUID.test(workspaceId)) return null;
    const hit = this.names.get(workspaceId);
    if (hit && hit.until > Date.now()) return hit.name;
    const res = await this.db.execute(
      sql`select name from workspaces where id = ${workspaceId}`,
    );
    const name = (res.rows[0]?.name as string | undefined) ?? null;
    this.names.set(workspaceId, { name, until: Date.now() + CACHE_MS });
    return name;
  }
}
