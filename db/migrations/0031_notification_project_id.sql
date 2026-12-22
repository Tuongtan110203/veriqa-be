ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES projects(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS notifications_project_idx
  ON notifications (user_id, workspace_id, project_id, created_at DESC);

-- Backfill existing project notifications from ?project=<uuid> in href first.
UPDATE notifications n
SET project_id = p.id
FROM projects p
WHERE n.project_id IS NULL
  AND p.workspace_id = n.workspace_id
  AND n.href ~ '[?&]project=[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'
  AND p.id = substring(
    n.href from '[?&]project=([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})'
  )::uuid;

-- Backfill remaining project notifications using the "<project name> · ..." body prefix
-- added by NotificationsService.send(), skipping workspace-level lifecycle notices.
WITH matched AS (
  SELECT DISTINCT ON (n.id)
    n.id AS notification_id,
    p.id AS project_id
  FROM notifications n
  JOIN projects p
    ON p.workspace_id = n.workspace_id
   AND (n.body = p.name OR n.body LIKE p.name || ' · %')
  WHERE n.project_id IS NULL
    AND n.title NOT IN (
      'A new project was created',
      'A project was archived',
      'A project was restored',
      'A project was permanently deleted'
    )
  ORDER BY n.id, length(p.name) DESC, p.created_at ASC
)
UPDATE notifications n
SET project_id = m.project_id
FROM matched m
WHERE n.id = m.notification_id;
