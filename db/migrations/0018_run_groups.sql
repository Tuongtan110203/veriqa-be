-- Hierarchical run groups / subgroups for Test Executions (Testomat-style)
CREATE TABLE IF NOT EXISTS run_groups (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_id uuid REFERENCES run_groups(id) ON DELETE CASCADE,
  name text NOT NULL,
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS run_groups_project_parent_idx
  ON run_groups (project_id, parent_id, position);

ALTER TABLE test_runs
  ADD COLUMN IF NOT EXISTS run_group_id uuid REFERENCES run_groups(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS test_runs_group_idx
  ON test_runs (run_group_id)
  WHERE run_group_id IS NOT NULL;
