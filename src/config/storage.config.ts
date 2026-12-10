import { registerAs } from '@nestjs/config';

const env = (name: string) => process.env[name]?.trim() || null;

/**
 * Where uploaded files (run evidence, later CI artifacts) are kept. All four R2_* keys set → Cloudflare R2;
 * otherwise files go to a local folder (dev/tests only — it isn't shared between servers).
 */
export const storageConfig = registerAs('storage', () => {
  const accountId = env('R2_ACCOUNT_ID');
  const accessKeyId = env('R2_ACCESS_KEY_ID');
  const secretAccessKey = env('R2_SECRET_ACCESS_KEY');
  const bucket = env('R2_BUCKET');
  return {
    r2:
      accountId && accessKeyId && secretAccessKey && bucket
        ? { accountId, accessKeyId, secretAccessKey, bucket }
        : null,
    localDir: env('STORAGE_LOCAL_DIR') ?? './storage',
  };
});

export type StorageConfig = ReturnType<typeof storageConfig>;
