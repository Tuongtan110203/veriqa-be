-- How many new failure groups the AI explains by itself after one CI run: each is one AI turn, so the project's
-- admins choose (it was fixed at 5). Only used while failure_auto_ai is on.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS failure_auto_limit smallint NOT NULL DEFAULT 10;
ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_failure_auto_limit_check;
ALTER TABLE projects ADD CONSTRAINT projects_failure_auto_limit_check CHECK (failure_auto_limit BETWEEN 1 AND 50);
