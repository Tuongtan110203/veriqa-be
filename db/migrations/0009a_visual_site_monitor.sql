-- Phase 9 — Veriqa visits the customer's website itself: pages to watch, a login, and each "check now"

CREATE TYPE visual_check_status AS ENUM ('running', 'done', 'failed');

-- How to sign in before the pages are opened (one per project). The password is stored encrypted.
CREATE TABLE visual_site_login (
  project_id         uuid PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  login_url          text NOT NULL,
  username           text NOT NULL,
  password_encrypted text NOT NULL,
  username_selector  text,                 -- null = find the field automatically
  password_selector  text,
  submit_selector    text,
  updated_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at         timestamptz NOT NULL DEFAULT now()
);

-- A page to watch. `name` is also the snapshot name (baselines and ignored areas follow it).
CREATE TABLE visual_targets (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       text NOT NULL,
  url        text NOT NULL,
  width      integer NOT NULL DEFAULT 1366 CHECK (width BETWEEN 320 AND 3840),
  full_page  boolean NOT NULL DEFAULT true,
  wait_ms    integer NOT NULL DEFAULT 1000 CHECK (wait_ms BETWEEN 0 AND 15000),
  position   integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, name)
);

-- One "check now": every page captured and compared once.
CREATE TABLE visual_checks (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  status       visual_check_status NOT NULL DEFAULT 'running',
  total        integer NOT NULL DEFAULT 0,
  done         integer NOT NULL DEFAULT 0,
  errors       jsonb NOT NULL DEFAULT '[]',     -- [{ "page": "Dashboard", "message": "…" }]
  error        text,                            -- the whole check failed (e.g. sign-in)
  triggered_by uuid REFERENCES users(id) ON DELETE SET NULL,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
CREATE INDEX visual_checks_project_idx ON visual_checks(project_id, started_at DESC);

-- A screenshot comes from a CI run (as before) or from a check
ALTER TABLE visual_snapshots
  ALTER COLUMN run_id DROP NOT NULL,
  ADD COLUMN check_id uuid REFERENCES visual_checks(id) ON DELETE CASCADE,
  ADD CONSTRAINT visual_snapshots_source_check CHECK (run_id IS NOT NULL OR check_id IS NOT NULL);
CREATE INDEX visual_snapshots_check_idx ON visual_snapshots(check_id);
