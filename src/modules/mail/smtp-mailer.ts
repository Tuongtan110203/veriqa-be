import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { Mailer, type MailMessage } from './mailer';

export type SmtpConfig = {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
};

/** Reads SMTP_* env vars; null when SMTP_HOST is unset (→ ConsoleMailer is used). */
export function smtpConfigFromEnv(): SmtpConfig | null {
  const host = process.env.SMTP_HOST;
  if (!host) return null;
  const port = Number(process.env.SMTP_PORT ?? 587);
  return {
    host,
    port,
    secure: (process.env.SMTP_SECURE ?? String(port === 465)) === 'true',
    user: process.env.SMTP_USER || undefined,
    pass: process.env.SMTP_PASS || undefined,
    from:
      process.env.MAIL_FROM ?? process.env.SMTP_USER ?? 'no-reply@veriqa.local',
  };
}

/** Real delivery over SMTP (Gmail, Mailtrap, SES SMTP, Resend SMTP, …). */
@Injectable()
export class SmtpMailer extends Mailer {
  override readonly delivers = true;
  private readonly logger = new Logger('Mail');
  private readonly transport: Transporter;

  constructor(private readonly cfg: SmtpConfig) {
    super();
    this.transport = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
    });
  }

  async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail({
      from: this.cfg.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
    this.logger.log(`sent → ${message.to} | ${message.subject}`);
  }
}
