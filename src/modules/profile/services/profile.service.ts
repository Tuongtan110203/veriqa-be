import { Injectable } from '@nestjs/common';
import { UnitOfWork } from '../../../db/database.module';
import { SessionService } from '../../auth/services/session.service';
import { PasswordHasher } from '../../security/password-hasher';
import {
  type ProfilePatch,
  UsersRepository,
} from '../../users/repositories/users.repository';
import { WorkspacesService } from '../../workspaces/services/workspaces.service';
import { ProfileErrors } from '../profile.errors';

/** The signed-in user's own account: profile, preferences, password. */
@Injectable()
export class ProfileService {
  constructor(
    private readonly users: UsersRepository,
    private readonly workspaces: WorkspacesService,
    private readonly hasher: PasswordHasher,
    private readonly sessions: SessionService,
    private readonly uow: UnitOfWork,
  ) {}

  /** Profile + the workspaces I belong to (what the app shell needs after sign-in). */
  async me(userId: string, impersonatedBy: string | null = null) {
    const [user, workspaces, admin] = await Promise.all([
      this.users.findProfile(userId),
      this.workspaces.listForUser(userId),
      impersonatedBy ? this.users.findProfile(impersonatedBy) : null,
    ]);
    return {
      user,
      workspaces,
      /** an admin of the platform is viewing the product as this user */
      impersonation: admin
        ? { admin: { name: admin.name, email: admin.email } }
        : null,
    };
  }

  update(userId: string, patch: ProfilePatch) {
    return this.users.updateProfile(userId, patch);
  }

  /**
   * Changes the password after checking the current one, and signs out every other device.
   * Accounts created via SSO (no password yet) can set one without `currentPassword`.
   */
  async changePassword(
    userId: string,
    currentPassword: string | undefined,
    newPassword: string,
    keepToken?: string,
  ) {
    const user = await this.users.findById(userId);
    if (!user) throw ProfileErrors.currentPasswordInvalid();
    if (user.passwordHash) {
      if (
        !currentPassword ||
        !(await this.hasher.verify(currentPassword, user.passwordHash))
      ) {
        throw ProfileErrors.currentPasswordInvalid();
      }
      if (currentPassword === newPassword) throw ProfileErrors.samePassword();
    }
    const passwordHash = await this.hasher.hash(newPassword);
    await this.uow.run(async (tx) => {
      await this.users.updatePasswordHashById(userId, passwordHash, tx);
      await this.sessions.revokeOthers(userId, keepToken, tx);
    });
    return { changed: true };
  }
}
