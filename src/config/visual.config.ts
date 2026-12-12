import { registerAs } from '@nestjs/config';

const env = (name: string) => process.env[name]?.trim() || null;

/**
 * The browser Veriqa opens customers' websites with (visual checks).
 * Private addresses (localhost, 10.x, 192.168.x, cloud metadata) are refused unless this is development
 * or VISUAL_ALLOW_PRIVATE_HOSTS=true: a server that opens URLs for users can be used to probe its own network.
 */
export const visualConfig = registerAs('visual', () => {
  const allow = env('VISUAL_ALLOW_PRIVATE_HOSTS');
  return {
    allowPrivateHosts:
      allow === null
        ? process.env.NODE_ENV !== 'production'
        : allow.toLowerCase() === 'true',
    /** 'chrome' | 'msedge' to use an installed browser instead of Playwright's Chromium */
    browserChannel: env('VISUAL_BROWSER_CHANNEL'),
    browserPath: env('VISUAL_BROWSER_PATH'),
  };
});

export type VisualConfig = ReturnType<typeof visualConfig>;
