-- Phase 3 — Playwright results: API tokens, runs, results, attachments
-- Screens: Executions, Execution detail, Dashboard, Analytics, Settings → API keys

CREATE TYPE run_status      AS ENUM ('queued', 'running', 'passed', 'failed', 'cancelled');
CREATE TYPE run_trigger     AS ENUM ('manual', 'ci', 'schedule', 'api');
CREATE TYPE attachment_kind AS ENUM ('screenshot', 'trace', 'video', 'log', 'dom_snapshot', 'other');

-- Settings → API keys (the CI reporter uploads results with these)
CREATE TABLE api_tokens (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id   uuid REFERENCES projects(id) ON DELETE CASCADE,  -- null = all projects
  name         text NOT NULL,
  prefix       text NOT NULL,                   -- 'vq_live_ab12' shown in the UI
  token_hash   text NOT NULL UNIQUE,
  scopes       text[] NOT NULL DEFAULT '{results:write}',
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  last_used_at timestamptz,
  expires_at   timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX api_tokens_workspace_idx ON api_tokens(workspace_id) WHERE revoked_at IS NULL;

-- One Playwright run ("Execution" in the UI)
CREATE TABLE test_runs (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number       integer NOT NULL,                -- #482
  name         text NOT NULL,
  status       run_status NOT NULL DEFAULT 'queued',
  trigger      run_trigger NOT NULL DEFAULT 'ci',
  environment  environment NOT NULL,
  branch       text,
  commit_sha   text,
  ci_provider  text,                            -- github_actions | gitlab_ci | …
  ci_url       text,
  browsers     text[] NOT NULL DEFAULT '{}',
  triggered_by uuid REFERENCES users(id) ON DELETE SET NULL,
  api_token_id uuid REFERENCES api_tokens(id) ON DELETE SET NULL,
  -- running totals, updated while results stream in
  total        integer NOT NULL DEFAULT 0,
  passed       integer NOT NULL DEFAULT 0,
  failed       integer NOT NULL DEFAULT 0,
  skipped      integer NOT NULL DEFAULT 0,
  flaky        integer NOT NULL DEFAULT 0,
  progress     smallint CHECK (progress BETWEEN 0 AND 100),
  duration_ms  integer,
  started_at   timestamptz,
  finished_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, number)
);
CREATE INDEX test_runs_project_time_idx ON test_runs(project_id, created_at DESC);
CREATE INDEX test_runs_active_idx ON test_runs(status) WHERE status IN ('queued', 'running');

-- One test × browser/project inside a run
CREATE TABLE test_results (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  run_id        uuid NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
  project_id    uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  test_case_id  uuid REFERENCES test_cases(id) ON DELETE SET NULL,  -- matched by @TC-123 tag / title
  title         text NOT NULL,
  file_path     text NOT NULL,
  line          integer,
  browser       text NOT NULL,                  -- Playwright project name
  status        test_result NOT NULL,
  duration_ms   integer NOT NULL DEFAULT 0,
  retries       smallint NOT NULL DEFAULT 0,
  error_message text,
  stack_trace   text,
  stdout        text,
  started_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX test_results_run_idx ON test_results(run_id, status);
CREATE INDEX test_results_case_history_idx ON test_results(test_case_id, created_at DESC);

CREATE TABLE result_attachments (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  result_id    uuid NOT NULL REFERENCES test_results(id) ON DELETE CASCADE,
  kind         attachment_kind NOT NULL,
  name         text NOT NULL,
  storage_key  text NOT NULL,
  content_type text NOT NULL,
  size_bytes   bigint NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX result_attachments_result_idx ON result_attachments(result_id);

-- Projects list / dashboard cards: case counts, automation, pass rate, last run
CREATE VIEW project_stats AS
SELECT
  p.id AS project_id,
  count(tc.id) FILTER (WHERE tc.deleted_at IS NULL)                  AS test_cases,
  count(tc.id) FILTER (WHERE tc.deleted_at IS NULL AND tc.automated) AS automated,
  lr.id         AS last_run_id,
  lr.status     AS last_run_status,
  lr.created_at AS last_run_at,
  CASE WHEN lr.total > 0 THEN round(100.0 * lr.passed / lr.total, 1) END AS pass_rate
FROM projects p
LEFT JOIN test_cases tc ON tc.project_id = p.id
LEFT JOIN LATERAL (
  SELECT r.id, r.status, r.created_at, r.total, r.passed
  FROM test_runs r
  WHERE r.project_id = p.id AND r.status IN ('passed', 'failed')
  ORDER BY r.created_at DESC
  LIMIT 1
) lr ON true
GROUP BY p.id, lr.id, lr.status, lr.created_at, lr.total, lr.passed;
