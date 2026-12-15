-- Allow hiding a project from a specific workspace member or viewer.
-- Workspace owners and admins still see every project.
ALTER TABLE project_members
  ADD COLUMN hidden boolean NOT NULL DEFAULT false;
