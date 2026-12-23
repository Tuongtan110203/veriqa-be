import { Inject, Injectable } from '@nestjs/common';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import { UnitOfWork } from '../../../db/database.module';
import {
  type UserIdentity,
  UsersRepository,
} from '../../users/repositories/users.repository';
import { InvitationsService } from '../../workspaces/services/invitations.service';
import { WorkspacesService } from '../../workspaces/services/workspaces.service';
import { AuthErrors } from '../auth.errors';
import { EmailVerificationService } from './email-verification.service';
import { PasswordHasher } from '../../security/password-hasher';
import { type IssuedSession, SessionService } from './session.service';

export type SignedIn = { user: UserIdentity; session: IssuedSession };

/**
 * Facade for the account flows the controller exposes. Each step is delegated:
 * hashing → PasswordHasher, codes → EmailVerificationService, sessions → SessionService,
 * persistence → repositories inside one UnitOfWork.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersRepository,
    private readonly workspaces: WorkspacesService,
    private readonly invitations: InvitationsService,
    private readonly hasher: PasswordHasher,
    private readonly verification: EmailVerificationService,
    private readonly sessions: SessionService,
    private readonly uow: UnitOfWork,
    @Inject(authConfig.KEY) private readonly cfg: AuthConfig,
  ) {}

  /**
   * Normal sign-up: creates the user (+ their first workspace as owner when `workspace` is given), then emails a code —
   * no session until verified. Without a workspace the app asks for one after verification (POST /workspaces).
   * Invited sign-up (`invitationToken`): see registerInvited.
   */
  async register(input: {
    name: string;
    email: string;
    workspace?: string;
    password: string;
    invitationToken?: string;
  }): Promise<
    | { email: string; verificationRequired: true; resendAfter: number }
    | (SignedIn & { verificationRequired: false; workspaceId: string })
  > {
    if (input.invitationToken)
      return this.registerInvited({
        ...input,
        invitationToken: input.invitationToken,
      });

    const existing = await this.users.findByEmail(input.email);
    if (existing?.emailVerifiedAt) throw AuthErrors.emailTaken();

    const passwordHash = await this.hasher.hash(input.password);
    await this.uow.run(async (tx) => {
      // Unverified account = nobody has proven they own this email yet (e.g. they left at the code step and
      // signed up again): the latest sign-up's name/password win and a fresh code is sent below.
      let userId: string;
      let hasWorkspace = false;
      if (existing) {
        userId = existing.id;
        await this.users.updateProfile(userId, { name: input.name }, tx);
        await this.users.updatePasswordHashById(userId, passwordHash, tx);
        hasWorkspace = (await this.workspaces.listForUser(userId)).length > 0;
      } else {
        const user = await this.users.create(
          { email: input.email, name: input.name, passwordHash },
          tx,
        );
        userId = user.id;
      }
      // Without a name the user creates the workspace after verifying (onboarding step).
      if (input.workspace && !hasWorkspace)
        await this.workspaces.createWithOwner(input.workspace, userId, tx);
    });

    // Signing up again within the cooldown keeps the code sent moments ago (it is still valid).
    await this.verification.sendCodeIfAllowed(input.email, input.name);
    return {
      email: input.email,
      verificationRequired: true,
      resendAfter: this.cfg.resendCooldownS,
    };
  }

  /**
   * Sign-up from an invitation link: no workspace of their own, they join the inviting one with the invited role.
   * The link was emailed to this address, which proves ownership → verified + signed in, no OTP step.
   */
  private async registerInvited(input: {
    name: string;
    email: string;
    password: string;
    invitationToken: string;
  }) {
    const inv = await this.invitations.openFor(
      input.invitationToken,
      input.email,
    );
    const existing = await this.users.findByEmail(input.email);
    if (existing?.emailVerifiedAt) throw AuthErrors.emailTaken();

    const passwordHash = await this.hasher.hash(input.password);
    const user = await this.uow.run(async (tx) => {
      // An unverified account (sign-up left at the code step) is taken over: the link proves the email.
      let userId: string;
      if (existing) {
        userId = existing.id;
        await this.users.updateProfile(userId, { name: input.name }, tx);
        await this.users.updatePasswordHashById(userId, passwordHash, tx);
      } else {
        userId = (
          await this.users.create(
            { email: input.email, name: input.name, passwordHash },
            tx,
          )
        ).id;
      }
      const verified = await this.users.markEmailVerified(input.email, tx);
      await this.invitations.joinNewUser(inv, userId, tx);
      return verified!;
    });
    await this.invitations.joined(inv.workspaceId, user.id, input.email);

    return {
      verificationRequired: false as const,
      workspaceId: inv.workspaceId,
      user,
      session: await this.sessions.issue(user.id, false),
    };
  }

  async verifyEmail(email: string, code: string): Promise<SignedIn> {
    const user = await this.verification.verify(email, code);
    return { user, session: await this.sessions.issue(user.id, false) };
  }

  async login(
    email: string,
    password: string,
    remember: boolean,
  ): Promise<SignedIn> {
    const user = await this.users.findByEmail(email);
    // Unknown email still costs one hash, so response time doesn't reveal which emails exist.
    const ok = user?.passwordHash
      ? await this.hasher.verify(password, user.passwordHash)
      : await this.hasher.verifyDummy(password);
    if (!user || !ok) throw AuthErrors.invalidCredentials();
    if (user.lockedAt) throw AuthErrors.accountLocked();

    if (!user.emailVerifiedAt) {
      await this.verification.sendCodeIfAllowed(user.email, user.name);
      throw AuthErrors.emailNotVerified(user.email);
    }

    const identity = { id: user.id, email: user.email, name: user.name };
    return {
      user: identity,
      session: await this.sessions.issue(user.id, remember),
    };
  }

  async logout(token: string | undefined) {
    if (token) await this.sessions.revoke(token);
  }
}
