-- Phase 2 change: AI keys live on the server only (one per provider, in env). Workspaces just pick models from
-- the server's catalog and set a monthly budget — no BYOK keys, no custom endpoints.
-- Models are stored as "<provider>:<model>" (e.g. anthropic:claude-opus-5-5, gateway:vcodex/auto).

ALTER TABLE workspace_ai_settings DROP CONSTRAINT IF EXISTS workspace_ai_settings_check;

UPDATE workspace_ai_settings SET
  default_model = CASE WHEN default_model LIKE 'claude-%' THEN 'anthropic:' || default_model
                       ELSE 'gateway:' || default_model END,
  light_model   = CASE WHEN light_model LIKE 'claude-%' THEN 'anthropic:' || light_model
                       ELSE 'gateway:' || light_model END
WHERE default_model NOT LIKE '%:%' OR light_model NOT LIKE '%:%';

ALTER TABLE workspace_ai_settings
  DROP COLUMN mode,
  DROP COLUMN provider,
  DROP COLUMN api_key_encrypted,
  DROP COLUMN api_key_last4,
  DROP COLUMN base_url,
  ALTER COLUMN default_model SET DEFAULT 'anthropic:claude-opus-5-5',
  ALTER COLUMN light_model SET DEFAULT 'anthropic:claude-haiku-5-5';

DROP TYPE ai_provider_mode;
