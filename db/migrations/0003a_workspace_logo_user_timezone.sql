-- Phase 3 follow-up — workspace logo (file in object storage) and the user's time zone

-- Storage key of the uploaded logo (R2 / local); null = coloured initials
ALTER TABLE workspaces ADD COLUMN logo_key text CHECK (logo_key IS NULL OR length(logo_key) <= 300);

-- IANA zone such as 'Asia/Ho_Chi_Minh'; null = use the browser's zone
ALTER TABLE users ADD COLUMN timezone text CHECK (timezone IS NULL OR length(timezone) BETWEEN 1 AND 64);
