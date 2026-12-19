-- A fingerprint of the diff an analysis read: a new commit with the same diff (rebase, empty commit) reuses the
-- analysis instead of asking the AI again.
ALTER TABLE pr_impact_analyses ADD COLUMN diff_hash text;
