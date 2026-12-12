-- Phase 3b — Per-project GitHub Actions CI connection for triggering Playwright runs from Veriqa UI.
CREATE TABLE project_ci_connections (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id      uuid NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  provider        text NOT NULL DEFAULT 'github_actions',
  repo_owner      text NOT NULL,
  repo_name       text NOT NULL,
  workflow_id     text NOT NULL DEFAULT 'playwright.yml',
  default_branch  text NOT NULL DEFAULT 'main',
  token_encrypted text NOT NULL,
  token_last4     text NOT NULL,
  connected_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER project_ci_connections_set_updated_at
  BEFORE UPDATE ON project_ci_connections
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
