-- Add enabled flag to project tags so teams can activate/deactivate tags in dropdowns.

ALTER TABLE tags
  ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT true;
