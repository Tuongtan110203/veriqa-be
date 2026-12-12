import { registerAs } from '@nestjs/config';

/** Typed Notion OAuth / Integration settings. */
export const notionConfig = registerAs('notion', () => {
  const clientId = process.env.NOTION_CLIENT_ID?.trim() || undefined;
  const clientSecret = process.env.NOTION_CLIENT_SECRET?.trim() || undefined;
  const appUrl = (process.env.APP_URL ?? 'http://localhost:3000').replace(
    /\/+$/,
    '',
  );
  const apiUrl = (process.env.API_URL ?? 'http://localhost:4000').replace(
    /\/+$/,
    '',
  );
  return {
    clientId,
    clientSecret,
    oauthEnabled: Boolean(clientId && clientSecret),
    appUrl,
    apiUrl,
  };
});

export type NotionConfig = ReturnType<typeof notionConfig>;
