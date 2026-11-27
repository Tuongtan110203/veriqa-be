-- Phase 8 — Self-healing locators
-- Screens: Self-Healing

CREATE TYPE heal_mode   AS ENUM ('off', 'suggest', 'auto_apply');
CREATE TYPE heal_status AS ENUM ('pending_review', 'auto_applied', 'approved', 'rejected');

CREATE TABLE healing_policies (
  project_id                uuid PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  mode                      heal_mode NOT NULL DEFAULT 'suggest',
  auto_apply_min_confidence real NOT NULL DEFAULT 0.95 CHECK (auto_apply_min_confidence BETWEEN 0 AND 1),
  require_rerun             boolean NOT NULL DEFAULT true,
  open_pull_request         boolean NOT NULL DEFAULT true,
  updated_by                uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at                timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE heal_events (
  id                  uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id          uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  result_id           uuid NOT NULL REFERENCES test_results(id) ON DELETE CASCADE,
  test_case_id        uuid REFERENCES test_cases(id) ON DELETE SET NULL,
  script_id           uuid REFERENCES scripts(id) ON DELETE SET NULL,
  file_path           text NOT NULL,
  line                integer,
  broken_locator      text NOT NULL,
  cause               text,
  evidence            jsonb NOT NULL DEFAULT '[]',   -- measured facts [string]
  element_box         jsonb,                         -- {x, y, w, h} on the DOM snapshot
  dom_snapshot_id     uuid REFERENCES result_attachments(id) ON DELETE SET NULL,
  status              heal_status NOT NULL DEFAULT 'pending_review',
  chosen_candidate_id uuid,                          -- FK added below (circular)
  verified_run_id     uuid REFERENCES test_runs(id) ON DELETE SET NULL,
  pull_request_id     uuid REFERENCES pull_requests(id) ON DELETE SET NULL,
  ai_job_id           uuid REFERENCES ai_jobs(id) ON DELETE SET NULL,
  reviewed_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at         timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX heal_events_queue_idx ON heal_events(project_id, status, created_at DESC);

CREATE TABLE heal_candidates (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  heal_event_id uuid NOT NULL REFERENCES heal_events(id) ON DELETE CASCADE,
  rank          smallint NOT NULL,
  locator       text NOT NULL,
  strategy      text NOT NULL,                  -- 'getByRole' | 'getByTestId' | 'css' …
  confidence    real NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  rationale     text NOT NULL DEFAULT '',
  UNIQUE (heal_event_id, rank)
);

ALTER TABLE heal_events
  ADD CONSTRAINT heal_events_chosen_candidate_fk
  FOREIGN KEY (chosen_candidate_id) REFERENCES heal_candidates(id) ON DELETE SET NULL;

CREATE TRIGGER healing_policies_set_updated_at BEFORE UPDATE ON healing_policies FOR EACH ROW EXECUTE FUNCTION set_updated_at();
