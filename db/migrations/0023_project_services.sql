-- A project's application may be several services (microservices), each in its own repository or in a folder
-- of a shared one (monorepo). PR Impact reads the pull requests of every repository listed here.
-- With none listed, the tests repository of project_ci_connections is read, as before.
CREATE TABLE project_services (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id      uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name            text NOT NULL,                     -- short name, 'payment'; tests are linked by tag 'service:payment'
  description     text NOT NULL DEFAULT '',
  repo_owner      text NOT NULL,
  repo_name       text NOT NULL,
  default_branch  text NOT NULL DEFAULT 'main',
  path_prefix     text NOT NULL DEFAULT '',          -- monorepo folder 'services/payment/'; '' = the whole repository
  token_encrypted text,                              -- NULL = the CI connection's token, else the workspace's GitHub
  token_last4     text,
  created_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_services_name_format CHECK (name ~ '^[a-z0-9][a-z0-9._-]{0,49}$'),
  CONSTRAINT project_services_prefix_format CHECK (path_prefix = '' OR path_prefix ~ '^[^/].*/$')
);
CREATE UNIQUE INDEX project_services_name_uq ON project_services(project_id, name);
CREATE UNIQUE INDEX project_services_place_uq
  ON project_services(project_id, lower(repo_owner), lower(repo_name), path_prefix);

-- The dependency graph, declared by people: "from" depends on "to", so a change to "to" can break "from".
CREATE TYPE service_dependency_kind AS ENUM ('calls', 'library', 'contract', 'event');
CREATE TABLE service_dependencies (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id      uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  from_service_id uuid NOT NULL REFERENCES project_services(id) ON DELETE CASCADE,
  to_service_id   uuid NOT NULL REFERENCES project_services(id) ON DELETE CASCADE,
  kind            service_dependency_kind NOT NULL DEFAULT 'calls',
  note            text NOT NULL DEFAULT '',
  created_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_dependencies_not_self CHECK (from_service_id <> to_service_id)
);
CREATE UNIQUE INDEX service_dependencies_uq ON service_dependencies(from_service_id, to_service_id, kind);
CREATE INDEX service_dependencies_project_idx ON service_dependencies(project_id);
CREATE INDEX service_dependencies_to_idx ON service_dependencies(to_service_id);

-- Which services an analysis found changed, and the ones that depend on them.
ALTER TABLE pr_impact_analyses ADD COLUMN services jsonb NOT NULL DEFAULT '[]';

-- Coverage now says which repository a path is in ('' = not said: matches any repository, as before).
ALTER TABLE case_source_files ADD COLUMN repo text NOT NULL DEFAULT '';
ALTER TABLE case_source_files DROP CONSTRAINT case_source_files_pkey;
ALTER TABLE case_source_files ADD PRIMARY KEY (test_case_id, repo, path);

-- The single "code repository" of 0022 becomes the project's first service.
INSERT INTO project_services (project_id, name, repo_owner, repo_name, default_branch, token_encrypted, token_last4, created_by)
SELECT project_id,
       left(regexp_replace(regexp_replace(lower(source_repo_name), '[^a-z0-9._-]+', '-', 'g'), '^[^a-z0-9]+', ''), 50),
       source_repo_owner, source_repo_name, source_default_branch, source_token_encrypted, source_token_last4, connected_by
FROM project_ci_connections
WHERE source_repo_owner IS NOT NULL
  AND left(regexp_replace(regexp_replace(lower(source_repo_name), '[^a-z0-9._-]+', '-', 'g'), '^[^a-z0-9]+', ''), 50) <> '';

ALTER TABLE project_ci_connections
  DROP CONSTRAINT project_ci_connections_source_pair,
  DROP COLUMN source_repo_owner,
  DROP COLUMN source_repo_name,
  DROP COLUMN source_default_branch,
  DROP COLUMN source_token_encrypted,
  DROP COLUMN source_token_last4;
