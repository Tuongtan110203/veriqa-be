import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../../common/auth.decorators';
import { ProjectsService } from '../../projects/services/projects.service';
import { WorkspacesService } from '../../workspaces/services/workspaces.service';
import { AdminErrors } from '../admin.errors';
import { AdminRepository, type Page } from '../repositories/admin.repository';

/** Workspaces and projects of every customer, as an admin of the platform changes them. */
@Injectable()
export class AdminWorkspacesService {
  constructor(
    private readonly repo: AdminRepository,
    private readonly workspaces: WorkspacesService,
    private readonly projects: ProjectsService,
  ) {}

  list(q: string, plan: string, status: string, p: Page) {
    return this.repo.workspaces(q, plan, status, p);
  }

  async get(id: string) {
    const ws = await this.repo.workspace(id);
    if (!ws) throw AdminErrors.notFound('Workspace');
    return ws;
  }

  private async target(id: string) {
    const ws = await this.repo.workspaceBrief(id);
    if (!ws) throw AdminErrors.notFound('Workspace');
    return ws;
  }

  private log(
    admin: AuthUser,
    action: string,
    ws: { id: string; name: string },
    details?: Record<string, unknown>,
  ) {
    return this.repo.logAction({
      adminId: admin.id,
      action,
      targetType: 'workspace',
      targetId: ws.id,
      targetLabel: ws.name,
      details,
    });
  }

  async setPlan(
    admin: AuthUser,
    id: string,
    body: { plan: string; cycle?: string; expiresAt?: string },
  ) {
    const ws = await this.target(id);
    const free = body.plan === 'free';
    await this.repo.setPlan(
      id,
      body.plan,
      free ? null : (body.cycle ?? null),
      free ? null : (body.expiresAt ?? null),
    );
    await this.log(admin, 'workspace.set_plan', ws, { ...body });
    return this.get(id);
  }

  async suspend(admin: AuthUser, id: string, reason?: string) {
    const ws = await this.target(id);
    await this.repo.setSuspended(id, reason ?? '');
    await this.log(admin, 'workspace.suspend', ws, { reason: reason ?? null });
    return this.get(id);
  }

  async restore(admin: AuthUser, id: string) {
    const ws = await this.target(id);
    await this.repo.setSuspended(id, null);
    await this.log(admin, 'workspace.restore', ws);
    return this.get(id);
  }

  /** Everything in it, its stored files included (the same path as an owner deleting it). */
  async remove(admin: AuthUser, id: string) {
    const ws = await this.target(id);
    await this.workspaces.delete({
      workspaceId: id,
      userId: admin.id,
      role: 'owner',
    });
    await this.log(admin, 'workspace.delete', ws);
  }

  listProjects(q: string, p: Page) {
    return this.repo.projects(q, p);
  }

  async removeProject(admin: AuthUser, id: string) {
    const project = await this.repo.projectBrief(id);
    if (!project) throw AdminErrors.notFound('Project');
    await this.projects.delete(
      { workspaceId: project.workspaceId, userId: admin.id, role: 'owner' },
      id,
    );
    await this.repo.logAction({
      adminId: admin.id,
      action: 'project.delete',
      targetType: 'project',
      targetId: id,
      targetLabel: `${project.key} ${project.name}`,
    });
  }
}
