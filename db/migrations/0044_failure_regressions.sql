-- AI Failure Analysis, closer to how teams work:
-- * a resolved failure group that fails again is reopened and marked as a regression (when, how many times);
-- * each project chooses whether a finished CI run with failures is also explained by the AI on its own
--   (grouping the failures is always automatic; the AI part spends AI turns, so it is off by default).
ALTER TABLE failure_clusters ADD COLUMN IF NOT EXISTS regressed_at timestamptz;
ALTER TABLE failure_clusters ADD COLUMN IF NOT EXISTS regressions integer NOT NULL DEFAULT 0;

ALTER TABLE projects ADD COLUMN IF NOT EXISTS failure_auto_ai boolean NOT NULL DEFAULT false;
