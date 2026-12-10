import { Injectable } from '@nestjs/common';
import type { Membership } from '../../workspaces/roles';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service';
import { ProjectErrors } from '../projects.errors';
import {
  type ProjectFields,
  ProjectsRepository,
} from '../repositories/projects.repository';

/** Project use cases. Callers are already authorised by the guards (workspace role checked). */
@Injectable()
export class ProjectsService {
  constructor(
    private readonly projects: ProjectsRepository,
    private readonly access: WorkspaceAccessService,
  ) {}

  list(membership: Membership, opts: { q?: string; archived?: boolean }) {
    return this.projects.list(membership.workspaceId, membership.userId, opts);
  }

  /** Raw project row (no per-user fields) — for guards and other modules that need key/workspace. */
  findById(projectId: string) {
    return this.projects.findById(projectId);
  }

  async get(projectId: string, userId: string) {
    const project = await this.projects.findView(projectId, userId);
    if (!project) throw ProjectErrors.notFound();
    return project;
  }

  /** The caller owns the project unless another member is named. */
  async create(membership: Membership, data: ProjectFields) {
    await this.assertKeyFree(membership.workspaceId, data.key);
    const ownerId = data.ownerId ?? membership.userId;
    await this.assertOwnerIsMember(membership.workspaceId, ownerId);
    const project = await this.projects.create(membership.workspaceId, {
      ...data,
      ownerId,
    });
    return this.get(project.id, membership.userId);
  }

  async update(
    membership: Membership,
    projectId: string,
    patch: Partial<ProjectFields>,
  ) {
    if (patch.key)
      await this.assertKeyFree(membership.workspaceId, patch.key, projectId);
    if (patch.ownerId)
      await this.assertOwnerIsMember(membership.workspaceId, patch.ownerId);
    await this.projects.update(projectId, patch);
    return this.get(projectId, membership.userId);
  }

  /** Archive hides the project from the active list; restore is the "undo". */
  async setArchived(
    membership: Membership,
    projectId: string,
    archived: boolean,
  ) {
    await this.projects.setArchived(projectId, archived);
    return this.get(projectId, membership.userId);
  }

  async delete(projectId: string) {
    await this.projects.delete(projectId);
  }

  async star(membership: Membership, projectId: string, starred: boolean) {
    await (starred
      ? this.projects.star(projectId, membership.userId)
      : this.projects.unstar(projectId, membership.userId));
    return { projectId, starred };
  }

  private async assertKeyFree(
    workspaceId: string,
    key: string,
    exceptId?: string,
  ) {
    if (await this.projects.keyExists(workspaceId, key, exceptId))
      throw ProjectErrors.keyTaken(key);
  }

  private async assertOwnerIsMember(workspaceId: string, userId: string) {
    try {
      await this.access.require(workspaceId, userId);
    } catch {
      throw ProjectErrors.ownerNotMember();
    }
  }
}
