import { Injectable } from '@nestjs/common';
import { ExecutionErrors } from '../executions.errors';
import type {
  CreateRunGroupDto,
  UpdateRunGroupDto,
} from '../dto/run-groups.dto';
import { RunGroupsRepository } from '../repositories/run-groups.repository';

@Injectable()
export class RunGroupsService {
  constructor(private readonly groups: RunGroupsRepository) {}

  list(projectId: string, kind?: 'manual' | 'automated') {
    return this.groups.list(projectId, kind);
  }

  async create(projectId: string, dto: CreateRunGroupDto) {
    const parentId = dto.parentId ?? null;
    let kind: 'manual' | 'automated' = dto.kind ?? 'manual';
    if (parentId) {
      const parent = await this.groups.find(projectId, parentId);
      if (!parent) throw ExecutionErrors.runGroupNotFound();
      kind = parent.kind;
    }
    const position =
      dto.position ?? (await this.groups.nextPosition(projectId, parentId));
    const created = await this.groups.create(projectId, {
      name: dto.name,
      kind,
      parentId,
      position,
    });
    return { ...created, runCount: 0, testCount: 0 };
  }

  async update(projectId: string, groupId: string, dto: UpdateRunGroupDto) {
    const existing = await this.groups.find(projectId, groupId);
    if (!existing) throw ExecutionErrors.runGroupNotFound();

    if (dto.parentId !== undefined && dto.parentId !== null) {
      const parent = await this.groups.find(projectId, dto.parentId);
      if (!parent) throw ExecutionErrors.runGroupNotFound();
      if (await this.groups.hasCycle(projectId, groupId, dto.parentId)) {
        throw ExecutionErrors.runGroupCycle();
      }
    }

    return this.groups.update(projectId, groupId, {
      name: dto.name,
      parentId: dto.parentId,
      position: dto.position,
    });
  }

  async remove(projectId: string, groupId: string) {
    const deleted = await this.groups.remove(projectId, groupId);
    if (!deleted) throw ExecutionErrors.runGroupNotFound();
    return { deleted: true, id: deleted.id };
  }
}
