-- The report a CI run publishes elsewhere (Allure), shown as a link on the run.
ALTER TABLE test_runs ADD COLUMN report_url text CHECK (report_url ~ '^https?://');
