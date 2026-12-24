-- Notices a workspace must get once (its plan is about to end or has ended, the month's AI turns are running out):
-- what was sent, so a restart or the next hourly check does not send it again. The key names the event and its
-- moment, e.g. 'plan-ending:2027-01-31T00:00:00Z' or 'ai-turns-100:2026-12'.
CREATE TABLE IF NOT EXISTS notification_once (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  key          text NOT NULL,
  sent_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, key)
);
