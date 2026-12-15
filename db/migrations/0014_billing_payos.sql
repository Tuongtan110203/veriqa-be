ALTER TABLE workspaces
  ADD COLUMN IF NOT EXISTS plan_cycle text,
  ADD COLUMN IF NOT EXISTS plan_expires_at timestamptz;

CREATE TABLE IF NOT EXISTS billing_orders (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  order_code bigint NOT NULL UNIQUE,
  plan text NOT NULL,
  cycle text NOT NULL,
  editors_billed integer NOT NULL,
  amount_vnd integer NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  provider text NOT NULL DEFAULT 'payos',
  payment_link_id text,
  checkout_url text,
  qr_code text,
  paid_at timestamptz,
  raw_webhook jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS billing_orders_ws_idx
  ON billing_orders (workspace_id, created_at DESC);
