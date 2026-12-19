import { registerAs } from '@nestjs/config';

/**
 * PR Impact. A pull request event from GitHub waits this long for the next one before it is analyzed, so a
 * developer pushing several commits in a row costs one analysis. PR_WEBHOOK_DELAY_MS, default 90 s.
 */
export const prImpactConfig = registerAs('prImpact', () => {
  const raw = Number(process.env.PR_WEBHOOK_DELAY_MS?.trim());
  return {
    webhookDelayMs: Number.isFinite(raw) && raw >= 0 ? raw : 90_000,
  };
});

export type PrImpactConfig = ReturnType<typeof prImpactConfig>;
