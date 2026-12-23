import { registerAs } from '@nestjs/config';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

const env = (name: string) => process.env[name]?.trim() || null;

/** Typed auth settings. Inject with: @Inject(authConfig.KEY) cfg: AuthConfig */
export const authConfig = registerAs('auth', () => {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32)
    throw new Error('AUTH_SECRET must be set (32+ chars) — see .env.example');
  return {
    secret,
    appUrl: (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
    /** days the activity log is kept (0 = for ever); older lines are removed once a day */
    activityRetentionDays: Math.max(
      0,
      Number(process.env.ACTIVITY_RETENTION_DAYS ?? 365) || 0,
    ),
    /** the admin site, for links in emails to platform admins (e.g. https://admin.veriqa.xyz) */
    adminUrl: (
      process.env.ADMIN_URL ??
      process.env.APP_URL ??
      'http://localhost:3000'
    ).replace(/\/$/, ''),
    /** Public address of this API: what OAuth clients are told to call. */
    apiUrl: (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, ''),
    secureCookie: process.env.NODE_ENV === 'production',
    sessionCookie: 'veriqa_session',
    /** the admin site's own session; a product session never opens it */
    adminSessionCookie: 'veriqa_admin_session',
    ssoStateCookie: 'veriqa_sso_state',
    sessionTtlMs: { remember: 30 * DAY, default: DAY },
    ssoStateTtlMs: 5 * MIN,
    otp: { ttlMs: 10 * MIN, maxAttempts: 5 },
    resetTtlMs: 30 * MIN,
    resendCooldownS: 30,
    inviteTtlMs: 7 * DAY,
    sso: {
      google: {
        clientId: env('GOOGLE_CLIENT_ID'),
        clientSecret: env('GOOGLE_CLIENT_SECRET'),
      },
      microsoft: {
        clientId: env('MICROSOFT_CLIENT_ID'),
        clientSecret: env('MICROSOFT_CLIENT_SECRET'),
        tenantId: env('MICROSOFT_TENANT_ID') ?? 'common',
      },
    },
  };
});

export type AuthConfig = ReturnType<typeof authConfig>;
