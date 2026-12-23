-- The activity log covers everything people do in the product (every write, sign-ins included), and must
-- outlive what it describes: a deleted workspace keeps its history (workspace_id set to null; the name is in
-- metadata), sign-ins have no workspace, and entity ids are not always UUIDs.
ALTER TYPE actor_type ADD VALUE IF NOT EXISTS 'anonymous';

ALTER TABLE audit_log ALTER COLUMN workspace_id DROP NOT NULL;
ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS audit_log_workspace_id_fkey;
ALTER TABLE audit_log ADD CONSTRAINT audit_log_workspace_id_fkey
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE SET NULL;
ALTER TABLE audit_log ALTER COLUMN entity_id TYPE text USING entity_id::text;

CREATE INDEX IF NOT EXISTS audit_log_time_idx ON audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_log_actor_time_idx ON audit_log (actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_log_action_idx ON audit_log (action);
