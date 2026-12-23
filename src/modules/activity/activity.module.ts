import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ActivityInterceptor } from './interceptors/activity.interceptor';
import { ActivityRepository } from './repositories/activity.repository';
import { ActivityRetentionService } from './services/activity-retention.service';

/** The product's activity log: every write by a person or an API token, written by one interceptor. */
@Module({
  providers: [
    ActivityRepository,
    ActivityRetentionService,
    { provide: APP_INTERCEPTOR, useClass: ActivityInterceptor },
  ],
  exports: [ActivityRetentionService],
})
export class ActivityModule {}
