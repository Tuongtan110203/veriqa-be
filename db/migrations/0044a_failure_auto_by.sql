-- Who switched on the automatic AI analysis: it runs in their name (AI turns, the job's owner), and only while
-- they are still an admin of the workspace, like the automatic Self-Healing scan.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS failure_auto_ai_by uuid REFERENCES users(id) ON DELETE SET NULL;
