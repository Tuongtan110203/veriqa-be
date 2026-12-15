-- 1. Test Plans & Milestones
CREATE TABLE IF NOT EXISTS test_plans (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  target_version text,
  due_date date,
  status text NOT NULL DEFAULT 'active',
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS test_plans_proj_idx ON test_plans (project_id, status, created_at DESC);

ALTER TABLE test_runs ADD COLUMN IF NOT EXISTS test_plan_id uuid REFERENCES test_plans(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS test_runs_plan_idx ON test_runs (test_plan_id) WHERE test_plan_id IS NOT NULL;

-- 2. Shared Steps
CREATE TABLE IF NOT EXISTS shared_steps (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title text NOT NULL,
  steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shared_steps_proj_idx ON shared_steps (project_id, created_at DESC);

ALTER TABLE test_steps ADD COLUMN IF NOT EXISTS shared_step_id uuid REFERENCES shared_steps(id) ON DELETE SET NULL;

-- 3. Project Environments & Matrix Configurations
CREATE TABLE IF NOT EXISTS project_environments (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  environment environment NOT NULL DEFAULT 'staging',
  browser text NOT NULL DEFAULT 'chromium',
  os text NOT NULL DEFAULT 'linux',
  base_url text,
  variables jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_environments_proj_idx ON project_environments (project_id, created_at ASC);

-- 4. Jira / Linear Bi-directional Issue Integrations
CREATE TABLE IF NOT EXISTS issue_integrations (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  provider text NOT NULL,
  base_url text NOT NULL DEFAULT '',
  project_key text NOT NULL DEFAULT '',
  api_token text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, provider)
);

ALTER TABLE bugs ADD COLUMN IF NOT EXISTS external_provider text;
ALTER TABLE bugs ADD COLUMN IF NOT EXISTS external_issue_key text;
ALTER TABLE bugs ADD COLUMN IF NOT EXISTS external_issue_url text;
ALTER TABLE bugs ADD COLUMN IF NOT EXISTS external_status text;

-- 5. Test Case Version History
CREATE TABLE IF NOT EXISTS test_case_versions (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  test_case_id uuid NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  version integer NOT NULL,
  title text NOT NULL,
  priority priority NOT NULL,
  type test_type NOT NULL,
  preconditions text NOT NULL DEFAULT '',
  steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  tags jsonb NOT NULL DEFAULT '[]'::jsonb,
  changed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  change_summary text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS test_case_versions_case_idx ON test_case_versions (test_case_id, version DESC);
