import { registerAs } from '@nestjs/config';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** Typed auth settings. Inject with: @Inject(authConfig.KEY) cfg: AuthConfig */
export const authConfig = registerAs('auth', () => {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32)
    throw new Error('AUTH_SECRET must be set (32+ chars) — see .env.example');
  return {
    secret,
    appUrl: process.env.APP_URL ?? 'http://localhost:3000',
    secureCookie: process.env.NODE_ENV === 'production',
    sessionCookie: 'veriqa_session',
    sessionTtlMs: { remember: 30 * DAY, default: DAY },
    otp: { ttlMs: 10 * MIN, maxAttempts: 5 },
    resetTtlMs: 30 * MIN,
    resendCooldownS: 30,
    inviteTtlMs: 7 * DAY,
  };
});

export type AuthConfig = ReturnType<typeof authConfig>;
