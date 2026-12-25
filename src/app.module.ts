import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { aiConfig } from './config/ai.config';
import { authConfig } from './config/auth.config';
import { githubConfig } from './config/github.config';
import { notionConfig } from './config/notion.config';
import { sepayConfig } from './config/sepay.config';
import { storageConfig } from './config/storage.config';
import { visualConfig } from './config/visual.config';
import { prImpactConfig } from './config/pr-impact.config';
import { opsConfig } from './config/ops.config';
import { DatabaseModule } from './db/database.module';
import { AiModule } from './modules/ai/ai.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AutomationModule } from './modules/automation/automation.module';
import { HealingModule } from './modules/healing/healing.module';
import { TestSchedulesModule } from './modules/test-schedules/test-schedules.module';
import { ExplorerModule } from './modules/explorer/explorer.module';
import { OAuthModule } from './modules/oauth/oauth.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PrImpactModule } from './modules/pr-impact/pr-impact.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { VisualModule } from './modules/visual/visual.module';
import { BugsModule } from './modules/bugs/bugs.module';
import { IntegrationsModule } from './modules/integrations/integrations.module';
import { ApiTokensModule } from './modules/api-tokens/api-tokens.module';
import { ExecutionsModule } from './modules/executions/executions.module';
import { FailureAnalysisModule } from './modules/failure-analysis/failure-analysis.module';
import { HealthModule } from './modules/health/health.module';
import { AdminModule } from './modules/admin/admin.module';
import { ActivityModule } from './modules/activity/activity.module';
import { OpsModule } from './modules/ops/ops.module';
import { AnnouncementsModule } from './modules/announcements/announcements.module';
import { ContactModule } from './modules/contact/contact.module';
import { McpModule } from './modules/mcp/mcp.module';
import { AuthModule } from './modules/auth/auth.module';
import { ProfileModule } from './modules/profile/profile.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { RequirementsModule } from './modules/requirements/requirements.module';
import { TestManagementModule } from './modules/test-management/test-management.module';
import { WorkspacesModule } from './modules/workspaces/workspaces.module';

@Module({
  imports: [
    // Typed config objects (registerAs) are loaded once and injectable everywhere.
    ConfigModule.forRoot({
      isGlobal: true,
      load: [
        authConfig,
        aiConfig,
        storageConfig,
        githubConfig,
        notionConfig,
        sepayConfig,
        visualConfig,
        prImpactConfig,
        opsConfig,
      ],
    }),
    // Default 300 req/min/IP (an SPA screen like Test Cases issues ~5–8 calls per edit); auth routes
    // tighten this with @Throttle. Off under Jest.
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 300 }],
      skipIf: () => process.env.NODE_ENV === 'test',
    }),
    DatabaseModule,
    AuthModule,
    ProfileModule,
    WorkspacesModule,
    ProjectsModule,
    TestManagementModule,
    AiModule,
    RequirementsModule,
    ApiTokensModule,
    ExecutionsModule,
    AnalyticsModule,
    FailureAnalysisModule,
    McpModule,
    BugsModule,
    AutomationModule,
    VisualModule,
    PrImpactModule,
    HealingModule,
    TestSchedulesModule,
    ExplorerModule,
    NotificationsModule,
    RealtimeModule,
    IntegrationsModule,
    OAuthModule,
    HealthModule,
    AdminModule,
    ActivityModule,
    OpsModule,
    AnnouncementsModule,
    ContactModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
