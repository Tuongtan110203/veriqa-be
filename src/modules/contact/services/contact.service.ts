import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppException } from '../../../common/app.exception';
import { type AuthConfig, authConfig } from '../../../config/auth.config';
import { type OpsConfig, opsConfig } from '../../../config/ops.config';
import { MailTemplates } from '../../mail/mail-templates';
import { Mailer } from '../../mail/mailer';
import { AdminAlertsService } from '../../ops/services/admin-alerts.service';
import type { ContactDto, ContactTopic } from '../dto/contact.dto';

const TOPICS: Record<ContactTopic, { en: string; vi: string }> = {
  sales: { en: 'Sales & demo', vi: 'Tư vấn & demo' },
  support: { en: 'Product support', vi: 'Hỗ trợ sản phẩm' },
  billing: { en: 'Billing', vi: 'Thanh toán' },
  security: { en: 'Security report', vi: 'Báo cáo bảo mật' },
  privacy: { en: 'Privacy & data request', vi: 'Quyền riêng tư & dữ liệu' },
  other: { en: 'Something else', vi: 'Vấn đề khác' },
};

/** The public contact form: the message goes to Veriqa's mailbox (Reply answers the sender), who gets a copy. */
@Injectable()
export class ContactService {
  private readonly log = new Logger('Contact');

  constructor(
    private readonly mailer: Mailer,
    private readonly alerts: AdminAlertsService,
    @Inject(opsConfig.KEY) private readonly ops: OpsConfig,
    @Inject(authConfig.KEY) private readonly auth: AuthConfig,
  ) {}

  async send(dto: ContactDto) {
    // filled by bots only: answer as if it went through
    if (dto.website?.trim()) return { sent: true };
    const topic = TOPICS[dto.topic];
    try {
      await this.mailer.send(
        MailTemplates.contactMessage({
          to: this.ops.contactEmail,
          topic: topic.en,
          name: dto.name,
          email: dto.email,
          company: dto.company || null,
          message: dto.message,
          appUrl: this.auth.appUrl,
        }),
      );
    } catch {
      throw new AppException(
        503,
        'CONTACT_UNAVAILABLE',
        `Your message could not be sent right now. Please email us at ${this.ops.contactEmail}.`,
      );
    }
    await this.alerts.record({
      kind: 'contact',
      key: dto.email,
      title: `${dto.name} wrote: ${topic.en}`,
      body: dto.message.slice(0, 300),
      details: {
        email: dto.email,
        company: dto.company ?? null,
        topic: dto.topic,
      },
    });
    // the copy for the sender is a courtesy: never fails the request
    const vi = dto.locale === 'vi';
    void this.mailer
      .send(
        MailTemplates.contactReceived({
          to: dto.email,
          name: dto.name,
          topic: vi ? topic.vi : topic.en,
          message: dto.message,
          vi,
          appUrl: this.auth.appUrl,
        }),
      )
      .catch((e: unknown) =>
        this.log.warn(`Confirmation not sent to ${dto.email}: ${String(e)}`),
      );
    return { sent: true };
  }
}
