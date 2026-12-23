import { Injectable, Logger } from '@nestjs/common';
import { UnitOfWork } from '../../../db/database.module';
import { PasswordHasher } from '../../security/password-hasher';
import { FileStorage } from '../../storage/file-storage';
import { StoredFilesRepository } from '../../storage/stored-files.repository';
import { ProfileErrors } from '../profile.errors';
import { AccountRepository } from '../repositories/account.repository';

/** A person's right to take their data with them and to leave. */
@Injectable()
export class AccountService {
  private readonly log = new Logger(AccountService.name);

  constructor(
    private readonly repo: AccountRepository,
    private readonly files: StoredFilesRepository,
    private readonly storage: FileStorage,
    private readonly hasher: PasswordHasher,
    private readonly uow: UnitOfWork,
  ) {}

  async export(userId: string) {
    return {
      exportedAt: new Date().toISOString(),
      ...(await this.repo.personalData(userId)),
    };
  }

  /** What deleting would do, so the person knows before typing their password. */
  async deletionPlan(userId: string) {
    const owned = await this.repo.ownedWorkspaces(userId);
    return {
      /** shared with other people: they would be left without an owner */
      blockedBy: owned.filter((w) => w.others > 0),
      /** nobody else is in them: deleted together with the account */
      removes: owned.filter((w) => w.others === 0),
    };
  }

  /**
   * An admin of the platform deletes the account: no password; workspaces only this user is in go with it.
   * Refused while the user is the only owner of a workspace others still use (delete or hand it over first).
   */
  async deleteByAdmin(userId: string) {
    const plan = await this.deletionPlan(userId);
    if (plan.blockedBy.length)
      throw ProfileErrors.ownsSharedWorkspace(
        plan.blockedBy.map((w) => w.name),
      );
    await this.remove(
      userId,
      plan.removes.map((w) => w.id),
    );
  }

  async delete(userId: string, password: string) {
    const hash = await this.repo.passwordHash(userId);
    if (!hash || !(await this.hasher.verify(password, hash)))
      throw ProfileErrors.currentPasswordInvalid();
    const plan = await this.deletionPlan(userId);
    if (plan.blockedBy.length)
      throw ProfileErrors.ownsSharedWorkspace(
        plan.blockedBy.map((w) => w.name),
      );

    await this.remove(
      userId,
      plan.removes.map((w) => w.id),
    );
  }

  private async remove(userId: string, ids: string[]) {
    const keys = (
      await Promise.all(ids.map((id) => this.files.ofWorkspace(id)))
    ).flat();
    await this.uow.run(async (tx) => {
      await this.repo.deleteWorkspaces(ids, tx);
      await this.repo.deleteUser(userId, tx);
    });
    if (keys.length)
      await this.storage
        .delete(keys)
        .catch((e: unknown) =>
          this.log.error(
            `Files left in storage: ${keys.join()} — ${String(e)}`,
          ),
        );
  }
}
