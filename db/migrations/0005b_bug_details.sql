-- Phase 5 — fuller bug reports (Jira-like): reproduction, priority, QA owner, versions, resolution, evidence

CREATE TYPE bug_resolution AS ENUM ('fixed', 'duplicate', 'cannot_reproduce', 'wont_fix', 'not_a_bug');

-- assignee_id stays the developer who fixes; qa_assignee_id is the tester who verifies
ALTER TABLE bugs
  ADD COLUMN steps_to_reproduce text NOT NULL DEFAULT '',
  ADD COLUMN expected_result    text NOT NULL DEFAULT '',
  ADD COLUMN actual_result      text NOT NULL DEFAULT '',
  ADD COLUMN priority           priority NOT NULL DEFAULT 'medium',
  ADD COLUMN qa_assignee_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN found_in_version   text NOT NULL DEFAULT '',
  ADD COLUMN fixed_in_version   text NOT NULL DEFAULT '',
  ADD COLUMN resolution         bug_resolution;
CREATE INDEX bugs_qa_assignee_idx ON bugs(qa_assignee_id);

-- the bug owns copies of its files: deleting the run it came from must not remove the evidence
CREATE TABLE bug_attachments (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  bug_id       uuid NOT NULL REFERENCES bugs(id) ON DELETE CASCADE,
  kind         attachment_kind NOT NULL,
  name         text NOT NULL,
  storage_key  text NOT NULL,
  content_type text NOT NULL,
  size_bytes   bigint NOT NULL,
  uploaded_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bug_attachments_bug_idx ON bug_attachments(bug_id, created_at);
