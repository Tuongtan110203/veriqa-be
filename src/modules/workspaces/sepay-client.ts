import { Inject, Injectable } from '@nestjs/common';
import { AppException } from '../../common/app.exception';
import { sepayConfig, type SepayConfig } from '../../config/sepay.config';

export type SepayWebhookPayload = {
  id?: number | string;
  gateway?: string;
  transactionDate?: string;
  accountNumber?: string;
  code?: string | null;
  content?: string;
  transferType?: string;
  transferAmount?: number;
  accumulated?: number;
  referenceCode?: string;
  description?: string;
};

export type SepayMatch = {
  matched: boolean;
  transactionId?: string;
  amount?: number;
  raw?: unknown;
};

export function buildVietQrImageUrl(opts: {
  bankCode: string;
  bankAccount: string;
  accountName?: string;
  amountVnd: number;
  transferContent: string;
}): string {
  const params = new URLSearchParams({
    amount: String(opts.amountVnd),
    addInfo: opts.transferContent,
  });
  if (opts.accountName) params.set('accountName', opts.accountName);
  return `https://img.vietqr.io/image/${encodeURIComponent(opts.bankCode)}-${encodeURIComponent(opts.bankAccount)}-compact2.png?${params.toString()}`;
}

export abstract class SepayClient {
  abstract findMatchingPayment(
    transferContent: string,
    minAmount: number,
  ): Promise<SepayMatch>;
}

@Injectable()
export class FetchSepayClient extends SepayClient {
  constructor(@Inject(sepayConfig.KEY) private readonly cfg: SepayConfig) {
    super();
  }

  async findMatchingPayment(
    transferContent: string,
    minAmount: number,
  ): Promise<SepayMatch> {
    if (!this.cfg.apiToken) return { matched: false };

    const res = await fetch(
      `${this.cfg.apiUrl}/userapi/transactions/list?limit=20`,
      {
        headers: {
          Authorization: `Bearer ${this.cfg.apiToken}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(15_000),
      },
    );

    const json = (await res.json().catch(() => ({}))) as {
      status?: number;
      transactions?: Array<{
        id?: string;
        amount_in?: string | number;
        transaction_content?: string;
      }>;
    };

    if (!res.ok) {
      throw new AppException(
        502,
        'BILLING_PROVIDER_ERROR',
        `SePay transaction check failed (${res.status}).`,
      );
    }

    const needle = transferContent.toUpperCase();
    const hit = (json.transactions ?? []).find((tx) => {
      const amt = Number(tx.amount_in ?? 0);
      const body = (tx.transaction_content ?? '').toUpperCase();
      return amt >= minAmount && body.includes(needle);
    });

    if (!hit) return { matched: false };
    return {
      matched: true,
      transactionId: hit.id,
      amount: Number(hit.amount_in ?? 0),
      raw: hit,
    };
  }
}
