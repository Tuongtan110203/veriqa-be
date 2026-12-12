-- Phase 4 — AI failure analysis, flaky detection, AI assistant (⌘J)
-- Screens: Failure Analysis, AI Assistant

CREATE TYPE failure_class  AS ENUM ('product_bug', 'test_script_issue', 'environment', 'flaky_timing', 'test_data');
CREATE TYPE failure_status AS ENUM ('new', 'investigating', 'resolved', 'ignored');
CREATE TYPE classified_by  AS ENUM ('ai', 'user');
CREATE TYPE chat_role      AS ENUM ('user', 'assistant');

-- Flaky detection (statistics over run history) + quarantine button
ALTER TABLE test_cases
  ADD COLUMN flaky_score    real CHECK (flaky_score BETWEEN 0 AND 1),
  ADD COLUMN quarantined_at timestamptz,
  ADD COLUMN quarantined_by uuid REFERENCES users(id) ON DELETE SET NULL;

-- Failures grouped by root cause (one AI analysis per cluster)
CREATE TABLE failure_clusters (
  id                  uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id          uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number              integer NOT NULL,         -- FA-<number>
  fingerprint         text NOT NULL,            -- normalised error + top frame hash
  title               text NOT NULL,
  error_message       text NOT NULL,
  stack_trace         text,
  classification      failure_class,
  classified_by       classified_by,
  confidence          real CHECK (confidence BETWEEN 0 AND 1),
  status              failure_status NOT NULL DEFAULT 'new',
  -- AI output: "evidence" is measured fact, the rest is hypothesis
  evidence            jsonb NOT NULL DEFAULT '[]',   -- [{label, detail, source}]
  hypotheses          jsonb NOT NULL DEFAULT '[]',   -- [{title, detail, confidence}]
  investigation_steps jsonb NOT NULL DEFAULT '[]',   -- [string]
  fixes               jsonb NOT NULL DEFAULT '[]',   -- [{title, detail, code?, target}]
  ai_job_id           uuid REFERENCES ai_jobs(id) ON DELETE SET NULL,
  occurrences         integer NOT NULL DEFAULT 0,
  first_seen_at       timestamptz NOT NULL DEFAULT now(),
  last_seen_at        timestamptz NOT NULL DEFAULT now(),
  assignee_id         uuid REFERENCES users(id) ON DELETE SET NULL,
  resolved_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  resolved_at         timestamptz,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, number),
  UNIQUE (project_id, fingerprint)
);
CREATE INDEX failure_clusters_status_idx ON failure_clusters(project_id, status, last_seen_at DESC);

-- Which failed results belong to which cluster ("related runs", "affected tests")
CREATE TABLE failure_occurrences (
  cluster_id uuid NOT NULL REFERENCES failure_clusters(id) ON DELETE CASCADE,
  result_id  uuid NOT NULL REFERENCES test_results(id) ON DELETE CASCADE,
  PRIMARY KEY (cluster_id, result_id)
);
CREATE INDEX failure_occurrences_result_idx ON failure_occurrences(result_id);

CREATE TABLE assistant_conversations (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_conversations_user_idx ON assistant_conversations(user_id, updated_at DESC);

CREATE TABLE assistant_messages (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  conversation_id uuid NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
  role            chat_role NOT NULL,
  content         text NOT NULL,
  ai_job_id       uuid REFERENCES ai_jobs(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_messages_conv_idx ON assistant_messages(conversation_id, created_at);

CREATE TRIGGER failure_clusters_set_updated_at        BEFORE UPDATE ON failure_clusters        FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER assistant_conversations_set_updated_at BEFORE UPDATE ON assistant_conversations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
