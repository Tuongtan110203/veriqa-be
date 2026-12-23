import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ActivityInterceptor } from './interceptors/activity.interceptor';
import { ActivityRepository } from './repositories/activity.repository';

/** The product's activity log: every write by a person or an API token, written by one interceptor. */
@Module({
  providers: [
    ActivityRepository,
    { provide: APP_INTERCEPTOR, useClass: ActivityInterceptor },
  ],
})
export class ActivityModule {}
