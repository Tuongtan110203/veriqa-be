import { Injectable } from '@nestjs/common';
import { type Executor, UnitOfWork } from '../../../db/database.module';
import type { CreateSuiteDto, UpdateSuiteDto } from '../dto/suites.dto';
import { SuitesRepository } from '../repositories/suites.repository';
import { TestCasesRepository } from '../repositories/test-cases.repository';
import { TestManagementErrors } from '../test-management.errors';

/** Suite tree of a project. Callers are authorised by ProjectAccessGuard. */
@Injectable()
export class SuitesService {
  constructor(
    private readonly suites: SuitesRepository,
    private readonly cases: TestCasesRepository,
    private readonly uow: UnitOfWork,
  ) {}

  list(projectId: string) {
    return this.suites.list(projectId);
  }

  async create(projectId: string, dto: CreateSuiteDto) {
    const parentId = dto.parentId ?? null;
    if (parentId) await this.require(projectId, parentId);
    const created = await this.suites.create(projectId, {
      name: dto.name,
      description: dto.description ?? '',
      parentId,
      kind: dto.kind ?? 'suite',
      position: await this.suites.nextPosition(projectId, parentId),
    });
    return this.view(projectId, created.id);
  }

  async update(projectId: string, suiteId: string, dto: UpdateSuiteDto) {
    const suite = await this.require(projectId, suiteId);
    const moving =
      dto.parentId !== undefined && dto.parentId !== suite.parentId;
    if (moving && dto.parentId) {
      await this.require(projectId, dto.parentId);
      const subtree = await this.suites.subtreeIds(suiteId);
      if (subtree.includes(dto.parentId))
        throw TestManagementErrors.suiteCycle();
    }
    await this.uow.run(async (tx) => {
      const parentId = moving ? (dto.parentId ?? null) : suite.parentId;
      await this.suites.update(
        suiteId,
        {
          name: dto.name,
          description: dto.description,
          kind: dto.kind,
          parentId: moving ? parentId : undefined,
          // Moved without an explicit position → append to the new parent.
          position:
            dto.position ??
            (moving
              ? await this.suites.nextPosition(projectId, parentId, tx)
              : undefined),
        },
        tx,
      );
    });
    return this.view(projectId, suiteId);
  }

  async delete(projectId: string, suiteId: string) {
    await this.require(projectId, suiteId);
    await this.uow.run(async (tx) => {
      const ids = await this.suites.subtreeIds(suiteId, tx);
      await this.cases.softDeleteBySuites(projectId, ids, tx);
      await this.suites.delete(suiteId, tx);
    });
  }

  /** The suite and its sub-suites — for "cases in this folder". 404 when not in the project. */
  async subtree(projectId: string, suiteId: string) {
    await this.require(projectId, suiteId);
    return this.suites.subtreeIds(suiteId);
  }

  async require(projectId: string, suiteId: string, db?: Executor) {
    const suite = await this.suites.find(projectId, suiteId, db);
    if (!suite) throw TestManagementErrors.suiteNotFound();
    return suite;
  }

  private async view(projectId: string, suiteId: string) {
    const all = await this.suites.list(projectId);
    return all.find((s) => s.id === suiteId)!;
  }
}
