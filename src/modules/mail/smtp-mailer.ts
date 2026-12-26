import { Injectable, Logger } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import nodemailer, { type Transporter } from 'nodemailer';
import { reportSystemEvent } from '../../common/system-events';
import { MAIL_LOGO } from './mail-logo';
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

const VERIFY_MS = 5_000;

/** Real delivery over SMTP (Gmail, Mailtrap, SES SMTP, Resend SMTP, …). */
@Injectable()
export class SmtpMailer extends Mailer {
  override readonly delivers = true;
  private readonly logger = new Logger('Mail');

  constructor(private readonly cfg: SmtpConfig) {
    super();
  }

  override async reachable(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const transport = await this.transport();
      await Promise.race([
        transport.verify(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), VERIFY_MS);
        }),
      ]);
      return true;
    } catch (e) {
      this.logger.warn(`Mail server not reachable: ${(e as Error).message}`);
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The address comes from the operating system's resolver, like for every other program. nodemailer asks
   * DNS servers itself, which times out on some networks (VPNs, company resolvers) and then nothing is sent.
   * The certificate is still checked against the server's name.
   */
  private async transport(): Promise<Transporter> {
    const { host, port, secure, user, pass } = this.cfg;
    const address = isIP(host)
      ? host
      : await lookup(host)
          .then((r) => r.address)
          .catch(() => host);
    return nodemailer.createTransport({
      host: address,
      port,
      secure,
      tls: isIP(host) ? undefined : { servername: host },
      auth: user ? { user, pass } : undefined,
    });
  }

  async send(message: MailMessage): Promise<void> {
    try {
      await (
        await this.transport()
      ).sendMail({
        from: this.cfg.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        replyTo: message.replyTo,
        // shown inside the message by the <img> of the layout
        attachments: message.html?.includes(`cid:${MAIL_LOGO.cid}`)
          ? [{ ...MAIL_LOGO, contentDisposition: 'inline' }]
          : undefined,
      });
    } catch (e) {
      reportSystemEvent({
        kind: 'mail',
        message: `Email to ${message.to} not sent: ${(e as Error).message}`,
        details: { to: message.to, subject: message.subject },
      });
      throw e;
    }
    this.logger.log(`sent → ${message.to} | ${message.subject}`);
  }
}
