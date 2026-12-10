-- Phase 3 — Test runs: manual execution (3a) and Playwright results from CI (3b)
-- Screens: Executions, Execution detail / manual runner, test-case drawer "Runs", Dashboard, Analytics, Settings → API keys

CREATE TYPE run_status      AS ENUM ('queued', 'running', 'passed', 'failed', 'cancelled');
CREATE TYPE run_trigger     AS ENUM ('manual', 'ci', 'schedule', 'api');
CREATE TYPE run_kind        AS ENUM ('manual', 'automated');
CREATE TYPE attachment_kind AS ENUM ('screenshot', 'trace', 'video', 'log', 'dom_snapshot', 'other');

-- Manual testers also mark a case/step Blocked (can't be tested now) or Retest (test again after a fix).
-- 'not_run' is shown as "Untested". (Added values aren't used elsewhere in this transaction, as Postgres requires.)
ALTER TYPE test_result ADD VALUE IF NOT EXISTS 'blocked';
ALTER TYPE test_result ADD VALUE IF NOT EXISTS 'retest';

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

-- One run ("Execution" in the UI): a manual test cycle, or one Playwright run from CI.
-- Manual: status 'running' while open, 'passed' / 'failed' once completed (failed = any failed or blocked case).
CREATE TABLE test_runs (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number       integer NOT NULL,                -- #482
  kind         run_kind NOT NULL DEFAULT 'automated',
  name         text NOT NULL,
  description  text NOT NULL DEFAULT '',
  status       run_status NOT NULL DEFAULT 'queued',
  trigger      run_trigger NOT NULL DEFAULT 'ci',
  environment  environment NOT NULL,
  build        text,                            -- app version / build under test
  branch       text,
  commit_sha   text,
  ci_provider  text,                            -- github_actions | gitlab_ci | …
  ci_url       text,
  browsers     text[] NOT NULL DEFAULT '{}',
  triggered_by uuid REFERENCES users(id) ON DELETE SET NULL,  -- creator of a manual run
  api_token_id uuid REFERENCES api_tokens(id) ON DELETE SET NULL,
  rerun_of_id  uuid REFERENCES test_runs(id) ON DELETE SET NULL,
  -- totals, recomputed whenever a result changes
  total        integer NOT NULL DEFAULT 0,
  passed       integer NOT NULL DEFAULT 0,
  failed       integer NOT NULL DEFAULT 0,
  skipped      integer NOT NULL DEFAULT 0,
  flaky        integer NOT NULL DEFAULT 0,
  blocked      integer NOT NULL DEFAULT 0,
  retest       integer NOT NULL DEFAULT 0,
  untested     integer NOT NULL DEFAULT 0,
  progress     smallint CHECK (progress BETWEEN 0 AND 100),
  duration_ms  integer,
  started_at   timestamptz,
  finished_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, number)
);
CREATE INDEX test_runs_project_time_idx ON test_runs(project_id, created_at DESC);
CREATE INDEX test_runs_active_idx ON test_runs(status) WHERE status IN ('queued', 'running');
CREATE INDEX test_runs_rerun_idx ON test_runs(rerun_of_id) WHERE rerun_of_id IS NOT NULL;

-- One test inside a run. Automated: one test × browser. Manual: one test case, with a snapshot of the case
-- as it was when the run was created (later edits to the case don't change what was tested).
CREATE TABLE test_results (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  run_id        uuid NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
  project_id    uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  test_case_id  uuid REFERENCES test_cases(id) ON DELETE SET NULL,  -- automated: matched by @TC-123 tag / title
  position      integer NOT NULL DEFAULT 0,     -- order in a manual run
  title         text NOT NULL,
  case_code     text,                           -- 'PAY-12' at the time of the run
  suite_name    text,
  priority      priority,
  preconditions text NOT NULL DEFAULT '',
  format        case_format,
  body          text,                           -- Markdown / Gherkin cases
  file_path     text,                           -- automated only
  line          integer,
  browser       text,                           -- automated: Playwright project name
  status        test_result NOT NULL DEFAULT 'not_run',
  assignee_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  actual_result text NOT NULL DEFAULT '',       -- what the tester saw
  executed_by   uuid REFERENCES users(id) ON DELETE SET NULL,  -- who set the current status
  executed_at   timestamptz,
  duration_ms   integer NOT NULL DEFAULT 0,
  retries       smallint NOT NULL DEFAULT 0,
  error_message text,
  stack_trace   text,
  stdout        text,
  started_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX test_results_run_idx ON test_results(run_id, position);
CREATE INDEX test_results_run_status_idx ON test_results(run_id, status);
CREATE INDEX test_results_case_history_idx ON test_results(test_case_id, created_at DESC);
CREATE INDEX test_results_assignee_idx ON test_results(assignee_id) WHERE assignee_id IS NOT NULL;

-- Manual runs: each step of the case snapshot, marked on its own
CREATE TABLE result_steps (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  result_id  uuid NOT NULL REFERENCES test_results(id) ON DELETE CASCADE,
  position   integer NOT NULL,
  action     text NOT NULL,
  data       text,
  expected   text NOT NULL DEFAULT '',
  status     test_result NOT NULL DEFAULT 'not_run',
  actual     text NOT NULL DEFAULT '',
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (result_id, position)
);

-- Evidence: screenshots / videos / logs (reporter or tester uploads); the bytes live in object storage (R2)
CREATE TABLE result_attachments (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  result_id    uuid NOT NULL REFERENCES test_results(id) ON DELETE CASCADE,
  step_id      uuid REFERENCES result_steps(id) ON DELETE CASCADE,   -- null = the whole case
  kind         attachment_kind NOT NULL,
  name         text NOT NULL,
  storage_key  text NOT NULL,
  content_type text NOT NULL,
  size_bytes   bigint NOT NULL,
  uploaded_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX result_attachments_result_idx ON result_attachments(result_id);
CREATE INDEX result_attachments_step_idx ON result_attachments(step_id) WHERE step_id IS NOT NULL;

-- Discussion on one result (manual runs)
CREATE TABLE result_comments (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  result_id  uuid NOT NULL REFERENCES test_results(id) ON DELETE CASCADE,
  author_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX result_comments_result_idx ON result_comments(result_id, created_at);

CREATE TRIGGER test_runs_set_updated_at       BEFORE UPDATE ON test_runs       FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER test_results_set_updated_at    BEFORE UPDATE ON test_results    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER result_steps_set_updated_at    BEFORE UPDATE ON result_steps    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER result_comments_set_updated_at BEFORE UPDATE ON result_comments FOR EACH ROW EXECUTE FUNCTION set_updated_at();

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
