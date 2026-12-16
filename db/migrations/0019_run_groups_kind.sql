-- Classify run groups as manual or automated so Manual and CI tabs stay separate
ALTER TABLE run_groups
  ADD COLUMN IF NOT EXISTS kind run_kind NOT NULL DEFAULT 'manual';

CREATE INDEX IF NOT EXISTS run_groups_project_kind_idx
  ON run_groups (project_id, kind, parent_id, position);
