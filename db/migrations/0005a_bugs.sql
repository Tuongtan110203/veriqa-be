-- Phase 5 — built-in bug tracking (replaces the planned Jira integration, 2026-12-11)
-- Screens: Bugs, "Create bug" on a failed test / failure cluster

CREATE TYPE bug_status AS ENUM ('open', 'in_progress', 'resolved', 'closed', 'rejected');

CREATE TABLE bugs (
  id                 uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id         uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number             integer NOT NULL,                -- 'BUG-12', per project
  title              text NOT NULL,
  description        text NOT NULL DEFAULT '',        -- steps to reproduce, expected / actual
  severity           priority NOT NULL DEFAULT 'medium',
  status             bug_status NOT NULL DEFAULT 'open',
  environment        text NOT NULL DEFAULT '',
  assignee_id        uuid REFERENCES users(id) ON DELETE SET NULL,
  reporter_id        uuid REFERENCES users(id) ON DELETE SET NULL,
  -- where it was found; the bug outlives any of these
  test_case_id       uuid REFERENCES test_cases(id) ON DELETE SET NULL,
  run_id             uuid REFERENCES test_runs(id) ON DELETE SET NULL,
  result_id          uuid REFERENCES test_results(id) ON DELETE SET NULL,
  failure_cluster_id uuid REFERENCES failure_clusters(id) ON DELETE SET NULL,
  resolved_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, number)
);
CREATE INDEX bugs_project_status_idx ON bugs(project_id, status);
CREATE INDEX bugs_assignee_idx ON bugs(assignee_id);
CREATE INDEX bugs_test_case_idx ON bugs(test_case_id);
CREATE INDEX bugs_run_idx ON bugs(run_id);
CREATE INDEX bugs_result_idx ON bugs(result_id);
CREATE INDEX bugs_cluster_idx ON bugs(failure_cluster_id);

CREATE TABLE bug_comments (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  bug_id     uuid NOT NULL REFERENCES bugs(id) ON DELETE CASCADE,
  author_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bug_comments_bug_idx ON bug_comments(bug_id, created_at);

CREATE TRIGGER bugs_set_updated_at BEFORE UPDATE ON bugs FOR EACH ROW EXECUTE FUNCTION set_updated_at();
