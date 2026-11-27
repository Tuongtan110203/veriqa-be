-- Phase 10 — AI Explorer agent, billing
-- Screens: AI Explorer, Settings → Plan & billing

CREATE TYPE severity            AS ENUM ('critical', 'high', 'medium', 'low');
CREATE TYPE finding_kind        AS ENUM ('bug', 'accessibility', 'console_error', 'ux', 'performance');
CREATE TYPE subscription_status AS ENUM ('trialing', 'active', 'past_due', 'canceled');

CREATE TABLE explorer_sessions (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id    uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  target_url    text NOT NULL,
  goal          text NOT NULL,
  persona       text,
  time_budget_s integer NOT NULL DEFAULT 600,
  guardrails    jsonb NOT NULL DEFAULT '{}',    -- blocked actions, allowed domains…
  validations   text[] NOT NULL DEFAULT '{}',
  status        job_status NOT NULL DEFAULT 'queued',
  ai_job_id     uuid REFERENCES ai_jobs(id) ON DELETE SET NULL,
  started_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  started_at    timestamptz,
  finished_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE explorer_steps (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  session_id     uuid NOT NULL REFERENCES explorer_sessions(id) ON DELETE CASCADE,
  seq            integer NOT NULL,
  url            text NOT NULL,
  action         text NOT NULL,
  x              real,
  y              real,
  screenshot_key text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, seq)
);

CREATE TABLE explorer_findings (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  session_id   uuid NOT NULL REFERENCES explorer_sessions(id) ON DELETE CASCADE,
  step_id      uuid REFERENCES explorer_steps(id) ON DELETE SET NULL,
  severity     severity NOT NULL,
  kind         finding_kind NOT NULL,
  title        text NOT NULL,
  page         text NOT NULL,
  evidence     text NOT NULL,
  ai_note      text,
  test_case_id uuid REFERENCES test_cases(id) ON DELETE SET NULL,  -- "create test case"
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX explorer_findings_session_idx ON explorer_findings(session_id);

CREATE TABLE subscriptions (
  workspace_id             uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  plan                     workspace_plan NOT NULL,
  status                   subscription_status NOT NULL,
  billing_provider         text NOT NULL,       -- 'stripe' | 'vnpay' | 'momo'
  provider_customer_id     text,
  provider_subscription_id text UNIQUE,
  currency                 char(3) NOT NULL DEFAULT 'USD',
  seats                    integer NOT NULL DEFAULT 1,
  current_period_end       timestamptz,
  cancel_at_period_end     boolean NOT NULL DEFAULT false,
  updated_at               timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER subscriptions_set_updated_at BEFORE UPDATE ON subscriptions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
