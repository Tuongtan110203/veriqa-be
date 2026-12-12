-- Things Veriqa now does on its own.

-- Self-healing: look for broken locators as soon as a CI run fails. Off by default: it spends AI budget.
ALTER TABLE healing_policies ADD COLUMN auto_scan boolean NOT NULL DEFAULT false;

-- Visual site checks on a timer.
CREATE TABLE visual_schedules (
  project_id  uuid PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  every_hours integer NOT NULL CHECK (every_hours IN (1, 24, 168)),
  next_run_at timestamptz NOT NULL,
  updated_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX visual_schedules_due_idx ON visual_schedules(next_run_at);
