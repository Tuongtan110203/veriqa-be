-- Add optional project logo/avatar object key and content type.

ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS avatar_key text,
  ADD COLUMN IF NOT EXISTS avatar_type text;
