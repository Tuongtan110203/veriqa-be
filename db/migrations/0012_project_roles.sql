-- A member's or viewer's role in one project. Workspace owners and admins keep their role everywhere.
CREATE TABLE project_members (
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  user_id      uuid NOT NULL,
  role         member_role NOT NULL CHECK (role <> 'owner'),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, user_id),
  -- leaving the workspace takes the project roles with it
  FOREIGN KEY (workspace_id, user_id) REFERENCES workspace_members(workspace_id, user_id) ON DELETE CASCADE
);
CREATE INDEX project_members_user_idx ON project_members(workspace_id, user_id);
