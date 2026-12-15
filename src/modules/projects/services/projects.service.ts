import { StoredFilesRepository } from '../../storage/stored-files.repository';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { FileStorage } from '../../storage/file-storage';
import type { Membership } from '../../workspaces/roles';
import { PlanLimitsService } from '../../workspaces/services/plan-limits.service';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service';
import { ProjectErrors } from '../projects.errors';
import {
  type ProjectFields,
  ProjectsRepository,
} from '../repositories/projects.repository';

export const MAX_PROJECT_AVATAR_BYTES = 5 * 1024 * 1024;

const AVATAR_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

export type UploadedAvatarFile = {
  originalname: string;
  size: number;
  buffer: Buffer;
};

/** Project use cases. Callers are already authorised by the guards (workspace role checked). */
@Injectable()
export class ProjectsService {
  constructor(
    private readonly projects: ProjectsRepository,
    private readonly access: WorkspaceAccessService,
    private readonly storage: FileStorage,
    private readonly files: StoredFilesRepository,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
    private readonly planLimits: PlanLimitsService,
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
    await this.planLimits.assertProjectSlot(membership.workspaceId);
    await this.assertKeyFree(membership.workspaceId, data.key);
    const ownerId = data.ownerId ?? membership.userId;
    await this.assertOwnerIsMember(membership.workspaceId, ownerId);
    const project = await this.projects.create(membership.workspaceId, {
      ...data,
      ownerId,
    });
    const view = await this.get(project.id, membership.userId);
    await this.notifications.send({
      workspaceId: membership.workspaceId,
      except: membership.userId,
      event: 'workspace',
      kind: 'info',
      title: 'A new project was created',
      body: view.description
        ? `${view.name} (${view.key}) — ${view.description}`
        : `${view.name} (${view.key}) is ready for requirements and test cases`,
      href: '/projects',
    });
    this.realtime.emitToWorkspace(membership.workspaceId, 'projects', view.id);
    return view;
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
    this.realtime.emitToWorkspace(
      membership.workspaceId,
      'projects',
      projectId,
    );
    return this.get(projectId, membership.userId);
  }

  /** Archive hides the project from the active list; restore is the "undo". */
  async setArchived(
    membership: Membership,
    projectId: string,
    archived: boolean,
  ) {
    if (!archived) {
      await this.planLimits.assertProjectSlot(membership.workspaceId);
    }
    await this.projects.setArchived(projectId, archived);
    const view = await this.get(projectId, membership.userId);
    await this.notifications.send({
      workspaceId: membership.workspaceId,
      except: membership.userId,
      event: 'workspace',
      kind: 'info',
      title: archived ? 'A project was archived' : 'A project was restored',
      body: archived
        ? `${view.name} (${view.key}) was moved to archive`
        : `${view.name} (${view.key}) is active again`,
      href: '/projects',
    });
    this.realtime.emitToWorkspace(
      membership.workspaceId,
      'projects',
      projectId,
    );
    return view;
  }

  async delete(membership: Membership, projectId: string) {
    const existing = await this.projects.findById(projectId);
    const keys = await this.files.ofProject(projectId);
    await this.projects.delete(projectId);
    if (keys.length) await this.storage.delete(keys).catch(() => undefined);
    await this.notifications.send({
      workspaceId: membership.workspaceId,
      except: membership.userId,
      event: 'workspace',
      kind: 'info',
      title: 'A project was permanently deleted',
      body: existing
        ? `${existing.name} (${existing.key}) and its stored files were removed`
        : undefined,
      href: '/projects',
    });
    this.realtime.emitToWorkspace(
      membership.workspaceId,
      'projects',
      projectId,
    );
  }

  async star(membership: Membership, projectId: string, starred: boolean) {
    await (starred
      ? this.projects.star(projectId, membership.userId)
      : this.projects.unstar(projectId, membership.userId));
    return { projectId, starred };
  }

  async uploadAvatar(
    membership: Membership,
    projectId: string,
    file: UploadedAvatarFile | undefined,
  ) {
    if (!file || !file.size) throw ProjectErrors.avatarMissing();
    const ext = extname(file.originalname || '').toLowerCase();
    const contentType = AVATAR_MIME_BY_EXT[ext];
    if (!contentType) throw ProjectErrors.invalidAvatarType();

    const prev = await this.projects.findAvatar(projectId);
    const key = `projects/${projectId}/avatar-${randomUUID()}${ext}`;
    await this.storage.put(key, file.buffer, contentType);
    try {
      await this.projects.setAvatar(projectId, key, contentType);
    } catch (e) {
      await this.storage.delete([key]).catch(() => undefined);
      throw e;
    }
    if (prev?.avatarKey) {
      await this.storage.delete([prev.avatarKey]).catch(() => undefined);
    }
    this.realtime.emitToWorkspace(
      membership.workspaceId,
      'projects',
      projectId,
    );
    return this.get(projectId, membership.userId);
  }

  async getAvatar(projectId: string) {
    const row = await this.projects.findAvatar(projectId);
    if (!row?.avatarKey) throw ProjectErrors.avatarNotFound();
    const obj = await this.storage.get(row.avatarKey);
    if (!obj) throw ProjectErrors.avatarNotFound();
    return {
      stream: obj.body,
      type: row.avatarType ?? 'image/png',
      length: obj.size,
    };
  }

  async removeAvatar(membership: Membership, projectId: string) {
    const prev = await this.projects.findAvatar(projectId);
    await this.projects.setAvatar(projectId, null, null);
    if (prev?.avatarKey) {
      await this.storage.delete([prev.avatarKey]).catch(() => undefined);
    }
    this.realtime.emitToWorkspace(
      membership.workspaceId,
      'projects',
      projectId,
    );
    return this.get(projectId, membership.userId);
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
