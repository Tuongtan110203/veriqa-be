import { FileStorage } from '../../storage/file-storage';
import { StoredFilesRepository } from '../../storage/stored-files.repository';
import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { type Executor, UnitOfWork } from '../../../db/database.module';
import { MembersRepository } from '../repositories/members.repository';
import {
  presentWorkspace,
  WorkspacesRepository,
} from '../repositories/workspaces.repository';
import type { Membership } from '../roles';
import { WorkspaceErrors } from '../workspaces.errors';

/** "Aurora Labs" → "aurora-labs"; Vietnamese diacritics are stripped ("Đội QA" → "doi-qa"). */
export function slugify(name: string): string {
  return (
    name
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/đ/gi, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'workspace'
  );
}

/** Workspace lifecycle: create (caller = owner), read, rename/recolour, delete. */
@Injectable()
export class WorkspacesService {
  constructor(
    private readonly workspaces: WorkspacesRepository,
    private readonly members: MembersRepository,
    private readonly uow: UnitOfWork,
    private readonly files: StoredFilesRepository,
    private readonly storage: FileStorage,
  ) {}

  /** Creates a workspace with a unique slug and makes `ownerId` its owner. Pass `db` to join a transaction. */
  async createWithOwner(
    name: string,
    ownerId: string,
    db?: Executor,
    color?: string,
  ) {
    const work = async (tx: Executor) => {
      const slug = await this.uniqueSlug(name, tx);
      const workspace = await this.workspaces.create(
        { slug, name, color, createdBy: ownerId },
        tx,
      );
      await this.members.add(workspace.id, ownerId, 'owner', tx);
      return { ...presentWorkspace(workspace), role: 'owner' as const };
    };
    return db ? work(db) : this.uow.run(work);
  }

  listForUser(userId: string) {
    return this.workspaces.listForUser(userId);
  }

  async get(membership: Membership) {
    const workspace = await this.workspaces.findById(membership.workspaceId);
    if (!workspace) throw WorkspaceErrors.notFound();
    return { ...presentWorkspace(workspace), role: membership.role };
  }

  async update(
    membership: Membership,
    patch: { name?: string; color?: string | null },
  ) {
    const workspace = await this.workspaces.update(
      membership.workspaceId,
      patch,
    );
    if (!workspace) throw WorkspaceErrors.notFound();
    return { ...presentWorkspace(workspace), role: membership.role };
  }

  async delete(membership: Membership) {
    // read before the rows go: afterwards nothing says which files were theirs
    const keys = await this.files.ofWorkspace(membership.workspaceId);
    await this.workspaces.delete(membership.workspaceId);
    if (keys.length) await this.storage.delete(keys).catch(() => undefined);
  }

  private async uniqueSlug(name: string, db?: Executor): Promise<string> {
    const base = slugify(name);
    if (!(await this.workspaces.slugExists(base, db))) return base;
    for (let i = 0; i < 5; i++) {
      const slug = `${base}-${randomBytes(2).toString('hex')}`;
      if (!(await this.workspaces.slugExists(slug, db))) return slug;
    }
    return `${base}-${randomBytes(4).toString('hex')}`;
  }
}
