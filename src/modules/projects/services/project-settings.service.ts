import { Injectable } from '@nestjs/common';
import type { UpdateCustomStatusesDto } from '../dto/project-settings.dto';
import {
  type CustomStatusesMap,
  ProjectSettingsRepository,
} from '../repositories/project-settings.repository';

@Injectable()
export class ProjectSettingsService {
  constructor(private readonly repo: ProjectSettingsRepository) {}

  getCustomStatuses(projectId: string): Promise<CustomStatusesMap> {
    return this.repo.getCustomStatuses(projectId);
  }

  setCustomStatuses(
    projectId: string,
    dto: UpdateCustomStatusesDto,
  ): Promise<CustomStatusesMap> {
    return this.repo.setCustomStatuses(projectId, {
      passed: dto.passed,
      failed: dto.failed,
      skipped: dto.skipped,
    });
  }
}
