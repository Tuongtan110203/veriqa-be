-- Setup steps of CI (Playwright's `*.setup.ts`, usually the sign-in) are not tests: pass rates leave them out.
-- The condition is the one of src/common/setup-results.ts, word for word, or Postgres does not use the index.
CREATE INDEX test_results_setup_idx ON test_results (run_id)
  WHERE test_case_id IS NULL AND file_path ~* '\.(setup|teardown)\.[cm]?[jt]sx?$';
