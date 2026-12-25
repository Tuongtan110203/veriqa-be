-- Automated tests that start on their own (GitHub workflow of the project), and the report of what they found.
-- The time is a local time in a zone, so it stays the same clock time when the clocks change.

CREATE TABLE test_schedules (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  enabled     boolean NOT NULL DEFAULT true,
  at_time     text NOT NULL CHECK (at_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  timezone    text NOT NULL,
  days        smallint[] NOT NULL CHECK (cardinality(days) BETWEEN 1 AND 7 AND days <@ ARRAY[1,2,3,4,5,6,7]::smallint[]),  -- 1 = Monday
  branch      text,                                          -- null = the default branch of the CI connection
  grep        text,                                          -- only tests whose title or tag matches; null = all
  next_run_at timestamptz NOT NULL,
  last_run_at timestamptz,
  last_run_id uuid REFERENCES test_runs(id) ON DELETE SET NULL,
  last_error  text,                                          -- why the last start failed; null = it started
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX test_schedules_project_idx ON test_schedules(project_id, created_at);
CREATE INDEX test_schedules_due_idx ON test_schedules(next_run_at) WHERE enabled;

CREATE TABLE test_reports (
  project_id   uuid PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  enabled      boolean NOT NULL DEFAULT true,
  at_time      text NOT NULL CHECK (at_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  timezone     text NOT NULL,
  days         smallint[] NOT NULL CHECK (cardinality(days) BETWEEN 1 AND 7 AND days <@ ARRAY[1,2,3,4,5,6,7]::smallint[]),
  branch       text,                                         -- null = runs of every branch
  recipients   uuid[] NOT NULL DEFAULT '{}',                 -- people; whoever left the project is skipped when sending
  slack        boolean NOT NULL DEFAULT false,
  next_send_at timestamptz NOT NULL,
  last_sent_at timestamptz,                                  -- the next report starts where this one ended
  updated_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX test_reports_due_idx ON test_reports(next_send_at) WHERE enabled;
