-- Phase 6 — "Run" on a script: the CI run Veriqa last started for it
ALTER TABLE scripts
  ADD COLUMN last_run_id uuid REFERENCES test_runs(id) ON DELETE SET NULL;
CREATE INDEX scripts_last_run_idx ON scripts(last_run_id);
