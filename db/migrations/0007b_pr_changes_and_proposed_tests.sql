-- Phase 7 — what a pull request changes, and the test cases proposed for what no test covers yet

-- changes: [{ "id": "C1", "title", "kind", "description", "files": [], "covered": [{ "code", "reason" }] }]
-- ai_status: 'done' | 'skipped' (AI not set up / over budget) | 'failed'; null = old analysis
ALTER TABLE pr_impact_analyses
  ADD COLUMN changes   jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN ai_status text,
  ADD COLUMN ai_note   text;

CREATE TYPE proposed_test_status AS ENUM ('proposed', 'accepted', 'rejected');

CREATE TABLE pr_proposed_tests (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  analysis_id   uuid NOT NULL REFERENCES pr_impact_analyses(id) ON DELETE CASCADE,
  change_id     text NOT NULL,                       -- 'C1' of the analysis
  change_title  text NOT NULL,
  title         text NOT NULL,
  preconditions text NOT NULL DEFAULT '',
  steps         jsonb NOT NULL DEFAULT '[]',         -- [{ "action", "expected" }]
  priority      priority NOT NULL DEFAULT 'medium',
  type          test_type NOT NULL DEFAULT 'functional',
  status        proposed_test_status NOT NULL DEFAULT 'proposed',
  test_case_id  uuid REFERENCES test_cases(id) ON DELETE SET NULL,   -- the case it became
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pr_proposed_tests_analysis_idx ON pr_proposed_tests(analysis_id);
