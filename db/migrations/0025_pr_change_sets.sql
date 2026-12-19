-- Change sets: pull requests of several repositories that make one change together (same branch name, or the
-- same ticket key such as VQA-123), analyzed and warned about as one.
CREATE TABLE pr_change_sets (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  key        text NOT NULL,                 -- 'branch:feat/x', 'ticket:VQA-123' or 'manual:<id>'
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pr_change_sets_key_uq UNIQUE (project_id, key)
);

ALTER TABLE pull_requests
  ADD COLUMN change_set_id uuid REFERENCES pr_change_sets(id) ON DELETE SET NULL,
  -- a person put it in a change set or took it out: automatic grouping leaves it alone
  ADD COLUMN change_set_manual boolean NOT NULL DEFAULT false;
CREATE INDEX pull_requests_change_set_idx ON pull_requests(change_set_id);

-- What the AI said about the other pull requests of the change set: do both sides agree?
ALTER TABLE pr_impact_analyses ADD COLUMN change_set jsonb;

-- Paths other repositories rely on (DTOs, API routes, shared rules), as globs relative to the service's folder.
ALTER TABLE project_services ADD COLUMN contract_paths text[] NOT NULL DEFAULT '{}';
