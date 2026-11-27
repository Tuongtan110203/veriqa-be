-- Phase 7 — PR impact analysis (risk score, smart test selection, coverage gaps)
-- Screens: Pull Requests

CREATE TYPE check_status AS ENUM ('pending', 'running', 'passed', 'failed');
CREATE TYPE risk_level   AS ENUM ('low', 'medium', 'high');
CREATE TYPE impact_kind  AS ENUM ('direct', 'indirect');

CREATE TABLE pr_impact_analyses (
  id                uuid PRIMARY KEY DEFAULT uuidv7(),
  pull_request_id   uuid NOT NULL REFERENCES pull_requests(id) ON DELETE CASCADE,
  head_sha          text NOT NULL,
  risk_score        smallint NOT NULL CHECK (risk_score BETWEEN 0 AND 100),
  risk_level        risk_level NOT NULL,
  factors           jsonb NOT NULL DEFAULT '[]',   -- [{label, weight}]
  areas             jsonb NOT NULL DEFAULT '[]',   -- [{id, label, tests}]
  selected_tests    integer NOT NULL,
  total_tests       integer NOT NULL,
  smart_duration_ms integer,
  full_duration_ms  integer,
  check_status      check_status NOT NULL DEFAULT 'pending',
  bot_comment_id    text,
  ai_job_id         uuid REFERENCES ai_jobs(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pull_request_id, head_sha)
);

CREATE TABLE pr_changed_files (
  analysis_id uuid NOT NULL REFERENCES pr_impact_analyses(id) ON DELETE CASCADE,
  path        text NOT NULL,
  additions   integer NOT NULL DEFAULT 0,
  deletions   integer NOT NULL DEFAULT 0,
  areas       text[] NOT NULL DEFAULT '{}',
  covered     boolean NOT NULL DEFAULT false,   -- false → "coverage gap → generate tests"
  PRIMARY KEY (analysis_id, path)
);

CREATE TABLE pr_impacted_tests (
  analysis_id  uuid NOT NULL REFERENCES pr_impact_analyses(id) ON DELETE CASCADE,
  test_case_id uuid NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  area         text NOT NULL,
  kind         impact_kind NOT NULL,
  reason       text NOT NULL,
  PRIMARY KEY (analysis_id, test_case_id)
);
