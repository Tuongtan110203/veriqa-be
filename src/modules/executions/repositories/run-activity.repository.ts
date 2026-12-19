import { Injectable } from '@nestjs/common';
import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { auditLog, users } from '../../../db/schema';

/** One field that changed: `from` / `to` are display strings (user ids are resolved when listed). */
export type RunChange = {
  field: string;
  from: string | null;
  to: string | null;
  /** `user` → from/to are user ids, shown as names. */
  kind?: 'user';
};

export type RunActivityMeta = {
  /** What the entry is about: a test of the run, a step of it, or the run itself. */
  target?: string;
  changes?: RunChange[];
  note?: string;
};

export const RUN_ENTITY = 'test_run';

/** Who did what on a test run — kept in `audit_log` (entity_type `test_run`). */
@Injectable()
export class RunActivityRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async record(
    actor: { workspaceId: string; userId: string },
    runId: string,
    action: string,
    meta: RunActivityMeta,
    db: Executor = this.db,
  ) {
    await db.insert(auditLog).values({
      workspaceId: actor.workspaceId,
      actorType: 'user',
      actorUserId: actor.userId,
      action,
      entityType: RUN_ENTITY,
      entityId: runId,
      metadata: meta,
    });
  }

  async list(runId: string, limit = 200) {
    const rows = await this.db
      .select({
        id: auditLog.id,
        action: auditLog.action,
        metadata: auditLog.metadata,
        createdAt: auditLog.createdAt,
        actorId: users.id,
        actorName: users.name,
      })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorUserId))
      .where(
        and(eq(auditLog.entityType, RUN_ENTITY), eq(auditLog.entityId, runId)),
      )
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(limit);

    const ids = new Set<string>();
    for (const r of rows)
      for (const c of (r.metadata as RunActivityMeta).changes ?? [])
        if (c.kind === 'user')
          for (const v of [c.from, c.to]) if (v) ids.add(v);
    const names = new Map<string, string>();
    if (ids.size) {
      const found = await this.db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, [...ids]));
      for (const u of found) names.set(u.id, u.name);
    }
    const show = (v: string | null) =>
      v ? (names.get(v) ?? 'Former member') : null;

    return rows.map((r) => {
      const meta = r.metadata as RunActivityMeta;
      return {
        id: r.id,
        action: r.action,
        actor: r.actorId ? { id: r.actorId, name: r.actorName } : null,
        target: meta.target ?? null,
        note: meta.note ?? null,
        changes: (meta.changes ?? []).map((c) =>
          c.kind === 'user'
            ? { field: c.field, from: show(c.from), to: show(c.to) }
            : { field: c.field, from: c.from, to: c.to },
        ),
        createdAt: r.createdAt,
      };
    });
  }
}
