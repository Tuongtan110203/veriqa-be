import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module';
import { SecurityModule } from '../security/security.module';
import { StorageModule } from '../storage/storage.module';
import { UsersModule } from '../users/users.module';
import {
  BillingController,
  SepayWebhookController,
} from './controllers/billing.controller';
import { FetchSepayClient, SepayClient } from './sepay-client';
import { BillingRepository } from './repositories/billing.repository';
import { CouponsRepository } from './repositories/coupons.repository';
import { CouponsService } from './services/coupons.service';
import { BillingService } from './services/billing.service';
import {
  InvitationsController,
  WorkspaceInvitationsController,
} from './controllers/invitations.controller';
import { MembersController } from './controllers/members.controller';
import { WorkspaceRoleGuard } from './guards/workspace-role.guard';
import { WorkspacesController } from './controllers/workspaces.controller';
import { InvitationsRepository } from './repositories/invitations.repository';
import { MembersRepository } from './repositories/members.repository';
import { WorkspacesRepository } from './repositories/workspaces.repository';
import { InvitationsService } from './services/invitations.service';
import { MembersService } from './services/members.service';
import { PlanLimitsService } from './services/plan-limits.service';
import { PlanRemindersService } from './services/plan-reminders.service';
import { WorkspaceAccessService } from './services/workspace-access.service';
import { WorkspaceLogoService } from './services/workspace-logo.service';
import { WorkspacesService } from './services/workspaces.service';

@Module({
  imports: [UsersModule, SecurityModule, MailModule, StorageModule],
  controllers: [
    WorkspacesController,
    BillingController,
    SepayWebhookController,
    MembersController,
    WorkspaceInvitationsController,
    InvitationsController,
  ],
  providers: [
    // repositories
    WorkspacesRepository,
    BillingRepository,
    CouponsRepository,
    MembersRepository,
    InvitationsRepository,
    // services
    WorkspaceAccessService,
    WorkspacesService,
    BillingService,
    CouponsService,
    PlanLimitsService,
    PlanRemindersService,
    { provide: SepayClient, useClass: FetchSepayClient },
    WorkspaceLogoService,
    MembersService,
    InvitationsService,
    // http
    WorkspaceRoleGuard,
  ],
  // WorkspaceAccessService lets other modules (projects…) enforce workspace roles.
  // InvitationsService lets auth sign up an invited person straight into the workspace.
  exports: [
    WorkspacesService,
    WorkspaceAccessService,
    InvitationsService,
    PlanLimitsService,
    PlanRemindersService,
    BillingService,
    CouponsService,
  ],
})
export class WorkspacesModule {}
