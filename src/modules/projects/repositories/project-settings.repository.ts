import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { type Database, InjectDb } from '../../../db/database.module';
import { projects } from '../../../db/schema';

export interface CustomStatusesMap {
  passed: string[];
  failed: string[];
  skipped: string[];
}

export const DEFAULT_CUSTOM_STATUSES: CustomStatusesMap = {
  passed: ['Expected behaviour', 'Management decision', 'Minor issue'],
  failed: ['Expected error', 'Known issue', 'Dependent defect'],
  skipped: [
    'Blocked',
    'Obsolete',
    'Missing implementation',
    'Unexecuted',
    'Not ready',
    'No time',
  ],
};

@Injectable()
export class ProjectSettingsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async getCustomStatuses(projectId: string): Promise<CustomStatusesMap> {
    const [row] = await this.db
      .select({ customStatuses: projects.customStatuses })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);

    const raw = (row?.customStatuses ?? {}) as Partial<CustomStatusesMap>;
    return {
      passed: Array.isArray(raw.passed)
        ? raw.passed
        : DEFAULT_CUSTOM_STATUSES.passed,
      failed: Array.isArray(raw.failed)
        ? raw.failed
        : DEFAULT_CUSTOM_STATUSES.failed,
      skipped: Array.isArray(raw.skipped)
        ? raw.skipped
        : DEFAULT_CUSTOM_STATUSES.skipped,
    };
  }

  async setCustomStatuses(
    projectId: string,
    statuses: CustomStatusesMap,
  ): Promise<CustomStatusesMap> {
    const [updated] = await this.db
      .update(projects)
      .set({
        customStatuses: statuses,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(projects.id, projectId))
      .returning({ customStatuses: projects.customStatuses });

    return (updated?.customStatuses as CustomStatusesMap) ?? statuses;
  }
}
