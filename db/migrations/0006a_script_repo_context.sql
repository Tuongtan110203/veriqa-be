-- Phase 6 — scripts written to the repository's own conventions

-- support_files: page objects / fixtures that go into the same pull request,
--   [{ "path", "content", "baseHash": null for a new file, "sentHash" }]
-- base_hash / sent_hash: what the file was in the repository when written, and what Veriqa last pushed;
--   a pull request never overwrites a file that someone else changed in between.
ALTER TABLE scripts
  ADD COLUMN support_files jsonb  NOT NULL DEFAULT '[]',
  ADD COLUMN context_files text[] NOT NULL DEFAULT '{}',  -- repository files the AI read
  ADD COLUMN base_hash     text,
  ADD COLUMN sent_hash     text;
