import { Module } from '@nestjs/common';
import { ActivityModule } from '../activity/activity.module';
import { AnnouncementsModule } from '../announcements/announcements.module';
import { AuthModule } from '../auth/auth.module';
import { FailureAnalysisModule } from '../failure-analysis/failure-analysis.module';
import { HealthModule } from '../health/health.module';
import { ProfileModule } from '../profile/profile.module';
import { ProjectsModule } from '../projects/projects.module';
import { SecurityModule } from '../security/security.module';
import { UsersModule } from '../users/users.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import {
  AdminAuthController,
  ImpersonationController,
} from './controllers/admin-auth.controller';
import { AdminOpsController } from './controllers/admin-ops.controller';
import { AdminController } from './controllers/admin.controller';
import { PlatformAdminGuard } from './guards/platform-admin.guard';
import { AdminRepository } from './repositories/admin.repository';
import { AdminAuthService } from './services/admin-auth.service';
import { AdminInsightsService } from './services/admin-insights.service';
import { AdminOpsService } from './services/admin-ops.service';
import { AdminUsersService } from './services/admin-users.service';
import { AdminWorkspacesService } from './services/admin-workspaces.service';

/** The admin site (admin-veriqa.xyz): people who run Veriqa manage every account and workspace. */
@Module({
  imports: [
    ActivityModule,
    AnnouncementsModule,
    AuthModule,
    FailureAnalysisModule,
    HealthModule,
    ProfileModule,
    ProjectsModule,
    SecurityModule,
    UsersModule,
    WorkspacesModule,
  ],
  controllers: [
    AdminAuthController,
    ImpersonationController,
    AdminController,
    AdminOpsController,
  ],
  providers: [
    AdminRepository,
    PlatformAdminGuard,
    AdminAuthService,
    AdminUsersService,
    AdminWorkspacesService,
    AdminInsightsService,
    AdminOpsService,
  ],
})
export class AdminModule {}
