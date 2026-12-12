import { registerAs } from '@nestjs/config';

/** Typed GitHub OAuth / Integration settings. */
export const githubConfig = registerAs('github', () => {
  const clientId = process.env.GITHUB_CLIENT_ID?.trim() || undefined;
  const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim() || undefined;
  const appUrl = (process.env.APP_URL ?? 'http://localhost:3000').replace(
    /\/+$/,
    '',
  );
  const apiUrl = (process.env.API_URL ?? 'http://localhost:4000').replace(
    /\/+$/,
    '',
  );
  // GitHub Enterprise Server, or a stand-in during tests
  const restUrl = (
    process.env.GITHUB_API_URL ?? 'https://api.github.com'
  ).replace(/\/+$/, '');
  return {
    restUrl,
    clientId,
    clientSecret,
    oauthEnabled: Boolean(clientId && clientSecret),
    appUrl,
    apiUrl,
  };
});

export type GithubConfig = ReturnType<typeof githubConfig>;
