-- Admin sessions end after 30 minutes without use (and 8 hours at most): when a session was last used.
-- Written by the admin guard at most once a minute; product sessions leave it empty.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_used_at timestamptz;
