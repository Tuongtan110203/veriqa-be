import { Global, Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module';
import { OpsRepository } from './repositories/ops.repository';
import { AdminAlertsService } from './services/admin-alerts.service';
import { AdminDigestService } from './services/admin-digest.service';
import { OpsSettingsService } from './services/ops-settings.service';
import { SystemEventsService } from './services/system-events.service';

/**
 * Running Veriqa without watching it: what went wrong on the server, alerts and a daily digest for the admins.
 * Global so billing can tell the admins about payments without importing the admin site. Routes live in the
 * admin module.
 */
@Global()
@Module({
  imports: [MailModule],
  providers: [
    OpsRepository,
    SystemEventsService,
    OpsSettingsService,
    AdminAlertsService,
    AdminDigestService,
  ],
  exports: [
    SystemEventsService,
    OpsSettingsService,
    AdminAlertsService,
    AdminDigestService,
  ],
})
export class OpsModule {}
