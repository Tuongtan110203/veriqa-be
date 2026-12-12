-- Phase 6 — Playwright scripts and the pull requests Veriqa opens for them
-- Screens: Automation
-- The repository and its token come from the project's GitHub CI connection (project_ci_connections).

CREATE TYPE script_status AS ENUM ('ai_generated', 'draft', 'in_review', 'approved');
CREATE TYPE pr_state      AS ENUM ('open', 'closed', 'merged');

CREATE TABLE pull_requests (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id       uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  repo             text NOT NULL,                 -- 'aurora/vinapay-web'
  number           integer NOT NULL,
  title            text NOT NULL,
  branch           text NOT NULL,
  base_branch      text NOT NULL,
  head_sha         text NOT NULL,
  author_login     text NOT NULL,
  url              text NOT NULL,
  state            pr_state NOT NULL DEFAULT 'open',
  additions        integer NOT NULL DEFAULT 0,
  deletions        integer NOT NULL DEFAULT 0,
  opened_by_veriqa boolean NOT NULL DEFAULT false,  -- PRs Veriqa opened (new scripts, heals)
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, repo, number)
);

CREATE TABLE scripts (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id      uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path            text NOT NULL,                -- 'tests/payments/qr-pay.spec.ts'
  status          script_status NOT NULL DEFAULT 'draft',
  content         text NOT NULL,
  notes           text[] NOT NULL DEFAULT '{}', -- what the AI assumed and a person has to check
  line_count      integer GENERATED ALWAYS AS (array_length(string_to_array(content, E'\n'), 1)) STORED,
  last_result     test_result NOT NULL DEFAULT 'not_run',
  author_id       uuid REFERENCES users(id) ON DELETE SET NULL,
  ai_job_id       uuid REFERENCES ai_jobs(id) ON DELETE SET NULL,
  approved_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  approved_at     timestamptz,
  pull_request_id uuid REFERENCES pull_requests(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, path)
);

CREATE TABLE script_test_cases (
  script_id    uuid NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
  test_case_id uuid NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  PRIMARY KEY (script_id, test_case_id)
);
CREATE INDEX script_test_cases_case_idx ON script_test_cases(test_case_id);

CREATE TRIGGER pull_requests_set_updated_at BEFORE UPDATE ON pull_requests FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER scripts_set_updated_at       BEFORE UPDATE ON scripts       FOR EACH ROW EXECUTE FUNCTION set_updated_at();
