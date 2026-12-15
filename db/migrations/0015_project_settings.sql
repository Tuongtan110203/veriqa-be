ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS custom_statuses jsonb NOT NULL DEFAULT '{"passed":["Expected behaviour","Management decision","Minor issue"],"failed":["Expected error","Known issue","Dependent defect"],"skipped":["Blocked","Obsolete","Missing implementation","Unexecuted","Not ready","No time"]}'::jsonb;

CREATE TABLE IF NOT EXISTS project_templates (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind text NOT NULL,
  name text NOT NULL,
  content text NOT NULL DEFAULT '',
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS project_templates_proj_idx
  ON project_templates (project_id, kind, created_at);
