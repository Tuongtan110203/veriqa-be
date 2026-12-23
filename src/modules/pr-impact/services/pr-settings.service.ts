import { Injectable } from '@nestjs/common';
import { UpdatePrSettingsDto } from '../dto/pr-settings.dto';
import { PrSettingsRepository } from '../repositories/pr-settings.repository';

/** How PR Impact behaves in one project. A project that never saved anything has the defaults. */
@Injectable()
export class PrSettingsService {
  constructor(private readonly repo: PrSettingsRepository) {}

  async get(projectId: string) {
    const row = await this.repo.find(projectId);
    return { blockMerge: row?.blockMerge ?? false };
  }

  async update(projectId: string, userId: string, dto: UpdatePrSettingsDto) {
    await this.repo.save(projectId, { blockMerge: dto.blockMerge }, userId);
    return this.get(projectId);
  }
}
