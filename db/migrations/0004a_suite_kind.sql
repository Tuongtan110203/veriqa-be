-- Add Testomat-style folder vs suite distinction to suites
CREATE TYPE suite_kind AS ENUM ('folder', 'suite');

ALTER TABLE suites
  ADD COLUMN kind suite_kind NOT NULL DEFAULT 'suite';
