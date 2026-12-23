-- Platform administration (admin-veriqa.xyz): people who run Veriqa itself, above every workspace.
-- users.is_platform_admin: may use the admin site (first ones come from PLATFORM_ADMIN_EMAILS at boot).
-- users.locked_at: an admin locked the account; it cannot sign in and its sessions stop working.
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_platform_admin boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_reason text;

-- workspaces.suspended_at: an admin suspended the workspace; its members get 423 WORKSPACE_SUSPENDED.
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS suspended_at timestamptz;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS suspended_reason text;

-- sessions.kind: 'app' (the product; one per account), 'admin' (the admin site, own cookie),
-- 'impersonation' (an admin viewing the product as this user; impersonated_by = that admin).
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'app';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS impersonated_by uuid REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
DO $$ BEGIN
  ALTER TABLE sessions ADD CONSTRAINT sessions_kind_check CHECK (kind IN ('app', 'admin', 'impersonation'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- What admins did, kept apart from the workspaces' own audit log.
CREATE TABLE IF NOT EXISTS admin_actions (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  admin_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  action       text NOT NULL,
  target_type  text NOT NULL,
  target_id    text,
  target_label text,
  details      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_actions_created_idx ON admin_actions (created_at DESC);
