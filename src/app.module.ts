import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { authConfig } from './config/auth.config';
import { DatabaseModule } from './db/database.module';
import { AuthModule } from './modules/auth/auth.module';
import { ProfileModule } from './modules/profile/profile.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { TestManagementModule } from './modules/test-management/test-management.module';
import { WorkspacesModule } from './modules/workspaces/workspaces.module';

@Module({
  imports: [
    // Typed config objects (registerAs) are loaded once and injectable everywhere.
    ConfigModule.forRoot({ isGlobal: true, load: [authConfig] }),
    // Default 100 req/min/IP; auth routes tighten this with @Throttle. Off under Jest.
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 100 }],
      skipIf: () => process.env.NODE_ENV === 'test',
    }),
    DatabaseModule,
    AuthModule,
    ProfileModule,
    WorkspacesModule,
    ProjectsModule,
    TestManagementModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
