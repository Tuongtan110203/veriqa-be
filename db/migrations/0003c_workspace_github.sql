-- Phase 3b — Workspace-level GitHub account connection (OAuth / PAT) for auto-listing repos, workflows & branches.
CREATE TABLE workspace_github_connections (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  workspace_id    uuid NOT NULL UNIQUE REFERENCES workspaces(id) ON DELETE CASCADE,
  github_login    text NOT NULL,
  avatar_url      text,
  token_encrypted text NOT NULL,
  token_last4     text NOT NULL,
  connected_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER workspace_github_connections_set_updated_at
  BEFORE UPDATE ON workspace_github_connections
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE project_ci_connections
  ALTER COLUMN token_encrypted DROP NOT NULL,
  ALTER COLUMN token_last4 DROP NOT NULL;
