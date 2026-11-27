import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module';
import { SecurityModule } from '../security/security.module';
import { UsersModule } from '../users/users.module';
import {
  InvitationsController,
  WorkspaceInvitationsController,
} from './http/invitations.controller';
import { MembersController } from './http/members.controller';
import { WorkspaceRoleGuard } from './http/workspace-role.guard';
import { WorkspacesController } from './http/workspaces.controller';
import { InvitationsRepository } from './repositories/invitations.repository';
import { MembersRepository } from './repositories/members.repository';
import { WorkspacesRepository } from './repositories/workspaces.repository';
import { InvitationsService } from './services/invitations.service';
import { MembersService } from './services/members.service';
import { WorkspaceAccessService } from './services/workspace-access.service';
import { WorkspacesService } from './services/workspaces.service';

@Module({
  imports: [UsersModule, SecurityModule, MailModule],
  controllers: [
    WorkspacesController,
    MembersController,
    WorkspaceInvitationsController,
    InvitationsController,
  ],
  providers: [
    // repositories
    WorkspacesRepository,
    MembersRepository,
    InvitationsRepository,
    // services
    WorkspaceAccessService,
    WorkspacesService,
    MembersService,
    InvitationsService,
    // http
    WorkspaceRoleGuard,
  ],
  // WorkspaceAccessService lets other modules (projects…) enforce workspace roles.
  // InvitationsService lets auth sign up an invited person straight into the workspace.
  exports: [WorkspacesService, WorkspaceAccessService, InvitationsService],
})
export class WorkspacesModule {}
