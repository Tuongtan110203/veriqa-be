import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { prImpactSettings } from '../../../db/schema';

@Injectable()
export class PrSettingsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async find(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(prImpactSettings)
      .where(eq(prImpactSettings.projectId, projectId));
    return row;
  }

  async save(
    projectId: string,
    values: { blockMerge: boolean },
    userId: string,
    db: Executor = this.db,
  ) {
    const set = {
      ...values,
      updatedBy: userId,
      updatedAt: new Date().toISOString(),
    };
    await db
      .insert(prImpactSettings)
      .values({ projectId, ...set })
      .onConflictDoUpdate({ target: prImpactSettings.projectId, set });
  }
}
