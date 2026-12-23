-- When each person last used the product (any signed-in request, written at most once a minute per person; an
-- admin viewing as them does not count). "Online" in the admin site = seen in the last 5 minutes.
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
UPDATE users SET last_seen_at = last_sign_in_at WHERE last_seen_at IS NULL;
