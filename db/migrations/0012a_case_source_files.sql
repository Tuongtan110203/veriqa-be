-- Which application files each automated test case runs through, as reported by CI (coverage).
CREATE TABLE case_source_files (
  test_case_id uuid NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  path         text NOT NULL,
  seen_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (test_case_id, path)
);
CREATE INDEX case_source_files_path_idx ON case_source_files(path);
