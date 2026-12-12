-- Phase 10 — AI Explorer agent. (Billing gets its own migration when payments are built.)

CREATE TYPE finding_kind AS ENUM ('bug', 'console_error', 'accessibility', 'ux', 'performance');

CREATE TABLE explorer_sessions (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id    uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  target_url    text NOT NULL,
  goal          text NOT NULL DEFAULT '',
  signed_in     boolean NOT NULL DEFAULT false,   -- the password itself is never stored
  max_steps     integer NOT NULL,
  time_budget_s integer NOT NULL,
  blocked_words text[] NOT NULL DEFAULT '{}',     -- on top of the built-in list
  status        job_status NOT NULL DEFAULT 'queued',
  stop_reason   text,                             -- done | max_steps | time | stopped
  summary       text,
  error         text,
  ai_job_id     uuid REFERENCES ai_jobs(id) ON DELETE SET NULL,
  started_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  finished_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX explorer_sessions_project_idx ON explorer_sessions(project_id, created_at DESC);

CREATE TABLE explorer_steps (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  session_id     uuid NOT NULL REFERENCES explorer_sessions(id) ON DELETE CASCADE,
  seq            integer NOT NULL,
  url            text NOT NULL,
  action         text NOT NULL,
  outcome        text,                            -- why it failed or was blocked
  x              real,                            -- 0–1 position on the screenshot
  y              real,
  screenshot_key text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, seq)
);

CREATE TABLE explorer_findings (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  session_id   uuid NOT NULL REFERENCES explorer_sessions(id) ON DELETE CASCADE,
  step_id      uuid REFERENCES explorer_steps(id) ON DELETE SET NULL,
  severity     priority NOT NULL,
  kind         finding_kind NOT NULL,
  from_ai      boolean NOT NULL,                  -- false = measured by the browser
  title        text NOT NULL,
  page         text NOT NULL,
  evidence     text NOT NULL,
  bug_id       uuid REFERENCES bugs(id) ON DELETE SET NULL,
  dismissed_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX explorer_findings_session_idx ON explorer_findings(session_id);

CREATE TABLE explorer_cases (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  session_id    uuid NOT NULL REFERENCES explorer_sessions(id) ON DELETE CASCADE,
  title         text NOT NULL,
  preconditions text NOT NULL DEFAULT '',
  steps         jsonb NOT NULL DEFAULT '[]',      -- [{action, expected}]
  priority      priority NOT NULL DEFAULT 'medium',
  test_case_id  uuid REFERENCES test_cases(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX explorer_cases_session_idx ON explorer_cases(session_id);
