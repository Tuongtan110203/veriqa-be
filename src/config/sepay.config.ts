import { registerAs } from '@nestjs/config';

export const sepayConfig = registerAs('sepay', () => ({
  bankCode: process.env.SEPAY_BANK_CODE?.trim() || 'TPB',
  bankAccount: process.env.SEPAY_BANK_ACCOUNT?.trim() ?? '',
  accountName: process.env.SEPAY_ACCOUNT_NAME?.trim() ?? '',
  webhookApiKey: process.env.SEPAY_WEBHOOK_API_KEY?.trim() ?? '',
  apiToken: process.env.SEPAY_API_TOKEN?.trim() ?? '',
  apiUrl: (process.env.SEPAY_API_URL?.trim() || 'https://my.sepay.vn').replace(
    /\/$/,
    '',
  ),
  allowSandbox: process.env.SEPAY_ALLOW_SANDBOX === 'true',
}));

export type SepayConfig = ReturnType<typeof sepayConfig>;
