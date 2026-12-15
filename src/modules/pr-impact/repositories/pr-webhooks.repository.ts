import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { type Database, InjectDb } from '../../../db/database.module';
import { projects, prWebhooks, workspaceMembers } from '../../../db/schema';
import { effectiveRole } from '../../projects/effective-role';

@Injectable()
export class PrWebhooksRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async find(projectId: string) {
    const [row] = await this.db
      .select()
      .from(prWebhooks)
      .where(eq(prWebhooks.projectId, projectId));
    return row;
  }

  async save(projectId: string, secretEncrypted: string, userId: string) {
    const values = { secretEncrypted, createdBy: userId, lastEventAt: null };
    await this.db
      .insert(prWebhooks)
      .values({ projectId, ...values })
      .onConflictDoUpdate({ target: prWebhooks.projectId, set: values });
  }

  async delete(projectId: string) {
    await this.db.delete(prWebhooks).where(eq(prWebhooks.projectId, projectId));
  }

  async touch(projectId: string) {
    await this.db
      .update(prWebhooks)
      .set({ lastEventAt: new Date().toISOString() })
      .where(eq(prWebhooks.projectId, projectId));
  }

  /** Who the automatic analysis acts for: whoever set the webhook up, with their role today. */
  async owner(projectId: string) {
    const [row] = await this.db
      .select({
        workspaceId: workspaceMembers.workspaceId,
        userId: workspaceMembers.userId,
        role: effectiveRole,
      })
      .from(prWebhooks)
      .innerJoin(projects, eq(projects.id, prWebhooks.projectId))
      .innerJoin(
        workspaceMembers,
        and(
          eq(workspaceMembers.workspaceId, projects.workspaceId),
          eq(workspaceMembers.userId, prWebhooks.createdBy),
        ),
      )
      .where(eq(prWebhooks.projectId, projectId));
    return row;
  }
}
