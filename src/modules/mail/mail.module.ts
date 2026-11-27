import { Logger, Module } from '@nestjs/common';
import { ConsoleMailer, Mailer } from './mailer';
import { SmtpMailer, smtpConfigFromEnv } from './smtp-mailer';

/** SMTP_HOST set → real emails via SmtpMailer; otherwise codes/links are printed to the server log. */
@Module({
  providers: [
    {
      provide: Mailer,
      useFactory: (): Mailer => {
        const smtp = smtpConfigFromEnv();
        if (smtp) return new SmtpMailer(smtp);
        new Logger('Mail').warn(
          'SMTP_HOST not set — emails are printed to this log, not delivered.',
        );
        return new ConsoleMailer();
      },
    },
  ],
  exports: [Mailer],
})
export class MailModule {}
