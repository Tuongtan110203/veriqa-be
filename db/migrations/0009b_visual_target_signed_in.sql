-- Phase 9 — a watched page can be one that is shown before signing in (the login page itself)
ALTER TABLE visual_targets ADD COLUMN signed_in boolean NOT NULL DEFAULT true;
