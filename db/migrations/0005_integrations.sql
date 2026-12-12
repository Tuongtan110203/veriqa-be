-- Phase 5 — Integrations (Notion, Jira, Testomat, Slack), MCP server, notifications, audit log
-- Screens: Requirements → Import from Notion, Test Cases → Import, Settings → Integrations / MCP / Notifications

CREATE TYPE integration_provider AS ENUM ('github', 'gitlab', 'jira', 'slack', 'notion', 'testomatio', 'xray', 'zephyr');
CREATE TYPE integration_status   AS ENUM ('connected', 'error', 'disconnected');
CREATE TYPE mcp_permission       AS ENUM ('read', 'run', 'write');
CREATE TYPE actor_type           AS ENUM ('user', 'api_token', 'mcp', 'system');
CREATE TYPE notification_kind    AS ENUM ('fail', 'pass', 'ai', 'mention', 'info');
CREATE TYPE notification_channel AS ENUM ('in_app', 'email', 'slack');

-- Requirements synced from Notion (keep-in-sync, "changed in Notion" alert)
ALTER TABLE requirements
  ADD COLUMN IF NOT EXISTS notion_page_id    text,
  ADD COLUMN IF NOT EXISTS notion_url        text,
  ADD COLUMN IF NOT EXISTS notion_path       text,
  ADD COLUMN IF NOT EXISTS last_synced_at    timestamptz,
  ADD COLUMN IF NOT EXISTS source_changed_at timestamptz;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'requirements_notion_source_chk') THEN
    ALTER TABLE requirements
      ADD CONSTRAINT requirements_notion_source_chk CHECK (source <> 'notion' OR notion_page_id IS NOT NULL);
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS requirements_notion_uq ON requirements(project_id, notion_page_id)
  WHERE notion_page_id IS NOT NULL;

-- Test cases imported from Testomat / Xray / Zephyr (duplicate detection by key)
ALTER TABLE test_cases
  ADD COLUMN external_source text,
  ADD COLUMN external_key    text,
  ADD CONSTRAINT test_cases_external_chk CHECK ((external_source IS NULL) = (external_key IS NULL));
CREATE UNIQUE INDEX test_cases_external_uq ON test_cases(project_id, external_source, external_key)
  WHERE external_source IS NOT NULL;

CREATE TABLE integrations (
  id                    uuid PRIMARY KEY DEFAULT uuidv7(),
  workspace_id          uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider              integration_provider NOT NULL,
  status                integration_status NOT NULL DEFAULT 'connected',
  external_account      text,                   -- GitHub org, Jira site, Slack team…
  config                jsonb NOT NULL DEFAULT '{}',   -- field mappings, default channel…
  credentials_encrypted text,                    -- AES-256-GCM (TokenService.encrypt)
  connected_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  connected_at          timestamptz NOT NULL DEFAULT now(),
  last_error            text,
  UNIQUE (workspace_id, provider)
);

-- Issues created in Jira/GitHub from a failure, an explorer finding, a visual diff…
CREATE TABLE external_issues (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id     uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  integration_id uuid REFERENCES integrations(id) ON DELETE SET NULL,
  provider       integration_provider NOT NULL,
  external_key   text NOT NULL,                 -- 'PAY-1234'
  url            text NOT NULL,
  title          text NOT NULL,
  status         text,
  source_type    text NOT NULL,                 -- 'failure_cluster' | 'explorer_finding' | 'visual_snapshot' | 'heal_event'
  source_id      uuid NOT NULL,
  created_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, external_key)
);
CREATE INDEX external_issues_source_idx ON external_issues(source_type, source_id);

-- Settings → MCP Server
CREATE TABLE mcp_server_settings (
  workspace_id   uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  enabled        boolean NOT NULL DEFAULT false,
  permission     mcp_permission NOT NULL DEFAULT 'read',
  disabled_tools text[] NOT NULL DEFAULT '{}',
  updated_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind         notification_kind NOT NULL,
  title        text NOT NULL,
  body         text NOT NULL DEFAULT '',
  href         text,
  read_at      timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_inbox_idx ON notifications(user_id, created_at DESC);
CREATE INDEX notifications_unread_idx ON notifications(user_id) WHERE read_at IS NULL;

-- Settings → Notifications matrix (event × channel)
CREATE TABLE notification_preferences (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  event        text NOT NULL,                   -- 'run_failed' | 'ai_analysis_ready' | 'mention' …
  channel      notification_channel NOT NULL,
  enabled      boolean NOT NULL DEFAULT true,
  PRIMARY KEY (user_id, workspace_id, event, channel)
);

-- Workspace activity + MCP activity log (who/what did which action)
CREATE TABLE audit_log (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_type    actor_type NOT NULL,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  api_token_id  uuid REFERENCES api_tokens(id) ON DELETE SET NULL,
  action        text NOT NULL,                  -- 'test_case.update', 'mcp.run_tests' …
  entity_type   text,
  entity_id     uuid,
  metadata      jsonb NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_workspace_time_idx ON audit_log(workspace_id, created_at DESC);
CREATE INDEX audit_log_entity_idx ON audit_log(entity_type, entity_id);

CREATE TRIGGER mcp_server_settings_set_updated_at BEFORE UPDATE ON mcp_server_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
