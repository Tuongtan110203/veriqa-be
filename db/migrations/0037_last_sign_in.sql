-- When each person last signed in to the product (password or Google/Microsoft; an admin viewing as them does not
-- count). Sessions could not tell it: they are deleted on sign-out and on the next sign-in, and their created_at only
-- exists since 0034 (older ones got that deploy's time). Filled from the activity log where it has the answer.
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_sign_in_at timestamptz;

UPDATE users u SET last_sign_in_at = l.at
FROM (
  SELECT actor_user_id, max(created_at) AS at FROM audit_log
  WHERE action IN ('auth.login', 'auth.register') AND actor_user_id IS NOT NULL
  GROUP BY actor_user_id
) l
WHERE l.actor_user_id = u.id AND u.last_sign_in_at IS NULL;
