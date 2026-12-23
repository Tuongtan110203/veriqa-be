-- Two-step sign-in (TOTP, RFC 6238) for the admin site; required for every platform admin.
-- mfa_secret_encrypted: the authenticator key, AES-256-GCM (TokenService.encrypt); null = not set up yet.
-- mfa_last_step: the last 30-second step accepted, so one code cannot be used twice.
-- mfa_recovery_hashes: HMACs of the unused one-time recovery codes.
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret_encrypted text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_last_step bigint;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_recovery_hashes text[] NOT NULL DEFAULT '{}';
