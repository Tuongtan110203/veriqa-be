-- Phase 1 — Test management: suites, test cases, steps, tags, edit history
-- Screens: Test Cases, Suites, CSV/Excel import

CREATE TYPE priority    AS ENUM ('critical', 'high', 'medium', 'low');
CREATE TYPE test_type   AS ENUM ('functional', 'regression', 'smoke', 'api', 'ui', 'e2e', 'performance', 'security');
CREATE TYPE test_result AS ENUM ('passed', 'failed', 'flaky', 'skipped', 'not_run');
CREATE TYPE case_status AS ENUM ('draft', 'in_review', 'active', 'deprecated');
CREATE TYPE case_format AS ENUM ('steps', 'markdown', 'gherkin');

CREATE TABLE suites (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_id   uuid REFERENCES suites(id) ON DELETE CASCADE,
  name        text NOT NULL,
  description text NOT NULL DEFAULT '',
  position    integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX suites_project_parent_idx ON suites(project_id, parent_id, position);

CREATE TABLE test_cases (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id    uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  suite_id      uuid REFERENCES suites(id) ON DELETE SET NULL,
  number        integer NOT NULL,               -- shown as <project key>-<number>
  title         text NOT NULL,
  module        text,                           -- functional area ("Payments", "Auth")
  priority      priority NOT NULL DEFAULT 'medium',
  type          test_type NOT NULL DEFAULT 'functional',
  status        case_status NOT NULL DEFAULT 'draft',
  format        case_format NOT NULL DEFAULT 'steps',
  preconditions text NOT NULL DEFAULT '',
  body          text,                           -- Markdown or Gherkin when format <> 'steps'
  automated     boolean NOT NULL DEFAULT false,
  owner_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  -- denormalised from the latest result (filled once runs arrive in phase 3)
  last_result   test_result NOT NULL DEFAULT 'not_run',
  last_run_at   timestamptz,
  created_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,                    -- soft delete
  UNIQUE (project_id, number)
);
CREATE INDEX test_cases_suite_idx  ON test_cases(suite_id) WHERE deleted_at IS NULL;
CREATE INDEX test_cases_filter_idx ON test_cases(project_id, status, priority, type) WHERE deleted_at IS NULL;

CREATE TABLE test_steps (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  test_case_id uuid NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  position     integer NOT NULL,
  action       text NOT NULL,
  data         text,
  expected     text NOT NULL DEFAULT '',
  UNIQUE (test_case_id, position) DEFERRABLE INITIALLY DEFERRED   -- allows reordering in one tx
);

CREATE TABLE tags (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       citext NOT NULL,
  color      text,
  UNIQUE (project_id, name)
);

CREATE TABLE test_case_tags (
  test_case_id uuid NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  tag_id       uuid NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (test_case_id, tag_id)
);
CREATE INDEX test_case_tags_tag_idx ON test_case_tags(tag_id);

-- Edit history: who changed what, when (full snapshot per version)
CREATE TABLE test_case_revisions (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  test_case_id   uuid NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  version        integer NOT NULL,
  snapshot       jsonb NOT NULL,                -- case + steps + tags at this version
  changed_fields text[] NOT NULL DEFAULT '{}',
  changed_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (test_case_id, version)
);

CREATE TRIGGER suites_set_updated_at     BEFORE UPDATE ON suites     FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER test_cases_set_updated_at BEFORE UPDATE ON test_cases FOR EACH ROW EXECUTE FUNCTION set_updated_at();
