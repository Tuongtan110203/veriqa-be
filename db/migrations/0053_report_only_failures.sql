-- The test report may be kept for bad news: sent only when a test fails or a scheduled run did not work.
ALTER TABLE test_reports
  ADD COLUMN only_failures boolean NOT NULL DEFAULT false,
  ADD COLUMN skipped_at timestamptz;   -- the last report left out because nothing failed; the next one starts there
