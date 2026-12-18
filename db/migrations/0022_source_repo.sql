-- A project may keep its application code apart from its tests repository.
-- project_ci_connections.repo_* stays the tests repo (scripts, workflow runs, self-healing).
-- source_repo_* is the repo whose pull requests PR Impact reads; both NULL = same repo as the tests.
ALTER TABLE project_ci_connections
  ADD COLUMN source_repo_owner text,
  ADD COLUMN source_repo_name text,
  ADD COLUMN source_default_branch text NOT NULL DEFAULT 'main',
  ADD COLUMN source_token_encrypted text,
  ADD COLUMN source_token_last4 text,
  ADD CONSTRAINT project_ci_connections_source_pair
    CHECK ((source_repo_owner IS NULL) = (source_repo_name IS NULL));
