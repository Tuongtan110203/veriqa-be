-- Bugs imported from Jira: their comments and files come along. What was copied is remembered by its Jira id, so
-- "Sync from Jira" adds only what is new and never copies the same comment or file twice. A Jira comment has no
-- Veriqa author: its writer's name is kept as text.
ALTER TABLE bug_comments ADD COLUMN IF NOT EXISTS external_id text;
ALTER TABLE bug_comments ADD COLUMN IF NOT EXISTS external_author text;
ALTER TABLE bug_attachments ADD COLUMN IF NOT EXISTS external_id text;

CREATE UNIQUE INDEX IF NOT EXISTS bug_comments_external_uq
  ON bug_comments (bug_id, external_id) WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS bug_attachments_external_uq
  ON bug_attachments (bug_id, external_id) WHERE external_id IS NOT NULL;

-- Finding the Veriqa bug of a Jira issue (import twice = update, not a second bug).
CREATE INDEX IF NOT EXISTS bugs_external_issue_idx
  ON bugs (project_id, external_provider, external_issue_key) WHERE external_issue_key IS NOT NULL;
