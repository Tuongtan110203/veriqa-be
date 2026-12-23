-- PR Impact: an analysis runs in the background (the AI may take minutes, longer than a proxy waits for a reply).
-- analyzing_since: set while one runs (an old value means the server stopped during it);
-- analyze_error: why the last one failed, cleared when the next one starts.
ALTER TABLE pull_requests ADD COLUMN IF NOT EXISTS analyzing_since timestamptz;
ALTER TABLE pull_requests ADD COLUMN IF NOT EXISTS analyze_error text;
