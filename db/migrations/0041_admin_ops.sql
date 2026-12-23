-- Running Veriqa alone: the system tells its admin what happened (daily digest, alerts), keeps a list of what went
-- wrong (server errors, mail that did not leave, webhooks refused, AI jobs that failed), lets the admin give a
-- workspace its own limits or a discount code, and show a message to customers inside the product.

-- What went wrong on the server. Kept 30 days (pruned with the activity log).
CREATE TABLE IF NOT EXISTS system_events (
  id         bigserial PRIMARY KEY,
  kind       text NOT NULL CHECK (kind IN ('http', 'mail', 'webhook', 'job')),
  message    text NOT NULL,
  details    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS system_events_time_idx ON system_events (created_at DESC);
CREATE INDEX IF NOT EXISTS system_events_kind_time_idx ON system_events (kind, created_at DESC);

-- Settings of the admin site itself (digest hour, alert thresholds…): one JSON value per key.
CREATE TABLE IF NOT EXISTS platform_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL
);

-- Alerts sent to the admins: also how a repeat is held back (same kind + key within a while).
CREATE TABLE IF NOT EXISTS admin_alerts (
  id         bigserial PRIMARY KEY,
  kind       text NOT NULL,   -- payment | ai_cost | errors | sign_ins | unmatched_payment | digest
  key        text NOT NULL DEFAULT '',
  title      text NOT NULL,
  body       text NOT NULL DEFAULT '',
  details    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_alerts_time_idx ON admin_alerts (created_at DESC);
CREATE INDEX IF NOT EXISTS admin_alerts_kind_key_idx ON admin_alerts (kind, key, created_at DESC);

-- A workspace's own limits, set by a Veriqa admin: a key missing = the plan's limit, null = unlimited.
-- Keys: editors, projects, testCases, aiTurnsPerMonth, storageBytes.
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS limit_overrides jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Discount codes for paid plans.
CREATE TABLE IF NOT EXISTS coupons (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  code             text NOT NULL UNIQUE CHECK (code = upper(code) AND code ~ '^[A-Z0-9_-]{3,32}$'),
  percent_off      integer CHECK (percent_off BETWEEN 1 AND 100),
  amount_off_vnd   integer CHECK (amount_off_vnd > 0),
  plans            text[],               -- null = every paid plan
  cycles           text[],               -- null = monthly and annual
  max_redemptions  integer CHECK (max_redemptions > 0),
  redemptions      integer NOT NULL DEFAULT 0,
  expires_at       timestamptz,
  active           boolean NOT NULL DEFAULT true,
  note             text NOT NULL DEFAULT '',
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((percent_off IS NULL) <> (amount_off_vnd IS NULL))
);

ALTER TABLE billing_orders ADD COLUMN IF NOT EXISTS coupon_id uuid REFERENCES coupons(id) ON DELETE SET NULL;
ALTER TABLE billing_orders ADD COLUMN IF NOT EXISTS discount_vnd integer NOT NULL DEFAULT 0;

-- Messages shown to customers inside the product (maintenance, news).
CREATE TABLE IF NOT EXISTS announcements (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  title        text NOT NULL,
  body         text NOT NULL DEFAULT '',
  tone         text NOT NULL DEFAULT 'info' CHECK (tone IN ('info', 'warning', 'success')),
  link_url     text,
  link_label   text,
  workspace_id uuid REFERENCES workspaces(id) ON DELETE CASCADE,   -- null = everyone
  starts_at    timestamptz NOT NULL DEFAULT now(),
  ends_at      timestamptz,
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS announcements_time_idx ON announcements (starts_at DESC);
