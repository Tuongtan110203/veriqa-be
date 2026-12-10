-- Phase 2 fix: store the BYOK key ciphertext as text ("v1.<iv>.<tag>.<data>", base64url) instead of bytea.
-- drizzle-kit cannot map bytea (db:pull turned it into citext), and nothing has been stored in this column yet.
ALTER TABLE workspace_ai_settings
  ALTER COLUMN api_key_encrypted TYPE text USING encode(api_key_encrypted, 'base64');
