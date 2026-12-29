-- A schedule may run chosen suites and folders (with everything below them) instead of a tag.
-- No foreign key on purpose: when the last chosen suite is deleted the ids stay, so the schedule reports that
-- nothing is left to run instead of quietly running every test.
ALTER TABLE test_schedules
  ADD COLUMN suite_ids uuid[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT test_schedules_one_selection CHECK (grep IS NULL OR cardinality(suite_ids) = 0);
