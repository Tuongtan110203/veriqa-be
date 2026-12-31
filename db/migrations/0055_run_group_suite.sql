-- A run group made from a suite or folder remembers it: its runs are found by the tests they ran, whatever the
-- group is called or wherever it stands. One group per suite and kind of run.
ALTER TABLE run_groups
  ADD COLUMN suite_id uuid REFERENCES suites(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX run_groups_suite_kind_key ON run_groups (suite_id, kind)
  WHERE suite_id IS NOT NULL;
