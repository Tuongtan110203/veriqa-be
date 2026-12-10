import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { aiConfig } from './config/ai.config';
import { authConfig } from './config/auth.config';
import { storageConfig } from './config/storage.config';
import { DatabaseModule } from './db/database.module';
import { AiModule } from './modules/ai/ai.module';
import { ExecutionsModule } from './modules/executions/executions.module';
import { HealthModule } from './modules/health/health.module';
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
      load: [authConfig, aiConfig, storageConfig],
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
    ExecutionsModule,
    HealthModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
