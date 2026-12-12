-- Phase 9 — Visual regression (baselines, pixel diff, AI region classification, masks)
-- Screens: Visual Regression

CREATE TYPE browser_name  AS ENUM ('chromium', 'firefox', 'webkit');
CREATE TYPE device_kind   AS ENUM ('desktop', 'mobile');
CREATE TYPE visual_status AS ENUM ('new', 'changed', 'passed', 'approved', 'rejected');
CREATE TYPE region_kind   AS ENUM ('regression', 'intentional', 'noise');

CREATE TABLE visual_baselines (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        text NOT NULL,                    -- snapshot name from the test
  route       text,
  browser     browser_name NOT NULL,
  viewport    text NOT NULL,                    -- '1440x900'
  device      device_kind NOT NULL DEFAULT 'desktop',
  storage_key text NOT NULL,
  is_current  boolean NOT NULL DEFAULT true,
  approved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  approved_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX visual_baselines_current_uq
  ON visual_baselines(project_id, name, browser, viewport) WHERE is_current;

CREATE TABLE visual_snapshots (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id       uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  run_id           uuid NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
  result_id        uuid REFERENCES test_results(id) ON DELETE SET NULL,
  baseline_id      uuid REFERENCES visual_baselines(id) ON DELETE SET NULL,  -- null = new snapshot
  name             text NOT NULL,
  route            text,
  browser          browser_name NOT NULL,
  viewport         text NOT NULL,
  device           device_kind NOT NULL DEFAULT 'desktop',
  storage_key      text NOT NULL,
  diff_storage_key text,
  diff_ratio       real NOT NULL DEFAULT 0,     -- share of changed pixels
  threshold        real NOT NULL DEFAULT 0.001,
  status           visual_status NOT NULL,
  verdict          text,                        -- AI one-line summary
  ai_job_id        uuid REFERENCES ai_jobs(id) ON DELETE SET NULL,
  reviewed_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX visual_snapshots_review_idx ON visual_snapshots(project_id, status, created_at DESC);
CREATE INDEX visual_snapshots_run_idx ON visual_snapshots(run_id);

CREATE TABLE visual_diff_regions (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  snapshot_id uuid NOT NULL REFERENCES visual_snapshots(id) ON DELETE CASCADE,
  code        text NOT NULL,                    -- 'R1'
  x real NOT NULL, y real NOT NULL, w real NOT NULL, h real NOT NULL,   -- % of the frame
  kind        region_kind,                      -- null until the AI (or a person) classifies it
  title       text NOT NULL DEFAULT '',
  evidence    jsonb NOT NULL DEFAULT '[]',      -- measured DOM / pixel facts
  reasoning   text,                             -- AI hypothesis
  confidence  real CHECK (confidence BETWEEN 0 AND 1),
  pixels      integer NOT NULL DEFAULT 0,
  UNIQUE (snapshot_id, code)
);

-- Masked (ignored) areas for dynamic content
CREATE TABLE visual_masks (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       text NOT NULL,                     -- snapshot name it applies to
  x real NOT NULL, y real NOT NULL, w real NOT NULL, h real NOT NULL,
  reason     text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX visual_masks_name_idx ON visual_masks(project_id, name);
