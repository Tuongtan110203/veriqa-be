import { Injectable } from '@nestjs/common';
import { UnitOfWork } from '../../../db/database.module';
import { TestManagementErrors } from '../../test-management/test-management.errors';
import { ExecutionErrors } from '../executions.errors';
import type {
  CreateRunGroupDto,
  RunGroupsFromSuitesDto,
  UpdateRunGroupDto,
} from '../dto/run-groups.dto';
import { RunGroupsRepository } from '../repositories/run-groups.repository';
import { planGroups } from '../run-grouping';

@Injectable()
export class RunGroupsService {
  constructor(
    private readonly groups: RunGroupsRepository,
    private readonly uow: UnitOfWork,
  ) {}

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

  /** Groups named and nested like the chosen suites; what has a group already stays as it is. */
  fromSuites(projectId: string, dto: RunGroupsFromSuitesDto) {
    return this.uow.run(async (tx) => {
      await this.groups.lock(projectId, tx);
      const suites = await this.groups.suites(projectId, tx);
      const known = new Set(suites.map((s) => s.id));
      if (dto.suiteIds.some((id) => !known.has(id)))
        throw TestManagementErrors.suiteNotFound();
      const present = await this.groups.nodes(projectId, dto.kind, tx);
      const plan = planGroups(suites, new Set(dto.suiteIds), present);

      for (const { groupId, suiteId } of plan.adopt)
        await this.groups.linkSuite(groupId, suiteId, tx);

      const nextIn = new Map<string | null, number>();
      for (const g of present)
        nextIn.set(
          g.parentId,
          Math.max(nextIn.get(g.parentId) ?? 0, g.position + 1),
        );
      const made = new Map<string, string>();
      for (const { suiteId, name, parent } of plan.create) {
        const parentId = parent
          ? (parent.existing ?? made.get(parent.suiteId)!)
          : null;
        const position = nextIn.get(parentId) ?? 0;
        nextIn.set(parentId, position + 1);
        const group = await this.groups.create(
          projectId,
          {
            name: name.slice(0, 120),
            kind: dto.kind,
            parentId,
            position,
            suiteId,
          },
          tx,
        );
        made.set(suiteId, group.id);
      }
      const sortedRuns =
        dto.sortRuns && dto.kind === 'automated'
          ? await this.groups.sortLooseRuns(projectId, tx)
          : 0;
      return {
        created: plan.create.length,
        existing: plan.existing,
        sortedRuns,
      };
    });
  }

  async update(projectId: string, groupId: string, dto: UpdateRunGroupDto) {
    const existing = await this.groups.find(projectId, groupId);
    if (!existing) throw ExecutionErrors.runGroupNotFound();

    if (dto.parentId !== undefined && dto.parentId !== null) {
      const parent = await this.groups.find(projectId, dto.parentId);
      if (!parent) throw ExecutionErrors.runGroupNotFound();
      if (parent.kind !== existing.kind) throw ExecutionErrors.runGroupKind();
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
