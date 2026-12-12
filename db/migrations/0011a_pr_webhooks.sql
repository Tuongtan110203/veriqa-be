-- GitHub tells Veriqa about pull requests (needs a public address).
CREATE TABLE pr_webhooks (
  project_id       uuid PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  secret_encrypted text NOT NULL,                  -- GitHub signs each call with it
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  last_event_at    timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
