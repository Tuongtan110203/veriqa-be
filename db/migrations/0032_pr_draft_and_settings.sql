-- PR Impact: draft pull requests and a per-project setting for the commit status.
--
-- A draft pull request is saved but not analyzed by the webhook (it is analyzed when marked ready for review).
ALTER TABLE pull_requests
  ADD COLUMN IF NOT EXISTS draft boolean NOT NULL DEFAULT false;

-- block_merge = false (default): "veriqa/impact" is always success and names what is left to review.
-- block_merge = true: it stays pending while proposed tests are undecided or cross-repository warnings remain,
-- so a branch protection rule that requires it holds the merge.
CREATE TABLE IF NOT EXISTS pr_impact_settings (
  project_id  uuid PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  block_merge boolean NOT NULL DEFAULT false,
  updated_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
