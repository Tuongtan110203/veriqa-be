-- Phase 3d — Workspace-level Notion connection + requirement import/sync metadata (pre-Phase 5).
CREATE TABLE workspace_notion_connections (
  id                    uuid PRIMARY KEY DEFAULT uuidv7(),
  workspace_id          uuid NOT NULL UNIQUE REFERENCES workspaces(id) ON DELETE CASCADE,
  notion_workspace_id   text NOT NULL,
  notion_workspace_name text NOT NULL,
  notion_workspace_icon text,
  bot_id                text,
  token_encrypted       text NOT NULL,
  token_last4           text NOT NULL,
  connected_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER workspace_notion_connections_set_updated_at
  BEFORE UPDATE ON workspace_notion_connections
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE requirements
  ADD COLUMN notion_page_id    text,
  ADD COLUMN notion_url        text,
  ADD COLUMN notion_path       text,
  ADD COLUMN last_synced_at    timestamptz,
  ADD COLUMN source_changed_at timestamptz,
  ADD CONSTRAINT requirements_notion_source_chk CHECK (source <> 'notion' OR notion_page_id IS NOT NULL);

CREATE UNIQUE INDEX requirements_notion_uq ON requirements(project_id, notion_page_id)
  WHERE notion_page_id IS NOT NULL;
