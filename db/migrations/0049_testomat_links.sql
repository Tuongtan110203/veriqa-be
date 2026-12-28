-- Remembers which Testomat.io suite a Veriqa suite or test case came from, so an import can show what is already here
-- and never brings it in twice. (The test itself is in test_cases.external_source / external_key.)
ALTER TABLE suites ADD COLUMN IF NOT EXISTS testomat_id text;
CREATE UNIQUE INDEX IF NOT EXISTS suites_testomat_uq ON suites (project_id, testomat_id) WHERE testomat_id IS NOT NULL;

-- The suite of the test in Testomat.io: stays the same when the case is moved in Veriqa.
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS testomat_suite_id text;
CREATE INDEX IF NOT EXISTS test_cases_testomat_suite_idx ON test_cases (project_id, testomat_suite_id) WHERE testomat_suite_id IS NOT NULL;
