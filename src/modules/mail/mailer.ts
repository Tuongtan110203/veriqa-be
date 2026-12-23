import { Injectable, Logger } from '@nestjs/common';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** Rich version; clients that can't render it show `text`. */
  html?: string;
  /** Where "Reply" goes (a contact form's sender). */
  replyTo?: string;
}

/**
 * Port: anything that can deliver an email. Services depend on this abstract class
 * (it doubles as the DI token); MailModule binds the adapter.
 */
export abstract class Mailer {
  /** True when messages reach real inboxes (SMTP); false when they are only logged/captured. */
  readonly delivers: boolean = false;
  abstract send(message: MailMessage): Promise<void>;
  /** Can the mail server be reached and signed in to right now? Sends nothing. */
  reachable(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

/** Dev adapter: no email provider in phase 0, so messages (codes, links) go to the server log. */
@Injectable()
export class ConsoleMailer extends Mailer {
  private readonly logger = new Logger('Mail');

  send(message: MailMessage): Promise<void> {
    this.logger.log(`→ ${message.to} | ${message.subject}\n${message.text}`);
    return Promise.resolve();
  }
}
