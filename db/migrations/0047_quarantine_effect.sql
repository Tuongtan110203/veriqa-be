-- Quarantine gets a real effect. A CI result remembers whether its test was quarantined when it arrived, so
-- changing the switch later never rewrites the history of a run.
ALTER TABLE test_results ADD COLUMN IF NOT EXISTS quarantined boolean NOT NULL DEFAULT false;
-- Executed results of quarantined tests: they are in none of passed / failed / flaky / blocked.
ALTER TABLE test_runs ADD COLUMN IF NOT EXISTS quarantined integer NOT NULL DEFAULT 0;

-- Who takes care of a flaky test, and what the AI found out about it.
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS flaky_assignee_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS flaky_analysis jsonb;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS flaky_analyzed_at timestamptz;
CREATE INDEX IF NOT EXISTS test_cases_flaky_assignee_idx ON test_cases (flaky_assignee_id) WHERE flaky_assignee_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS test_cases_quarantined_idx ON test_cases (project_id) WHERE quarantined_at IS NOT NULL;

-- Tests that passed in their last 10 runs are not flaky any more (computed the same way from now on).
WITH per_run AS (
  SELECT tr.test_case_id,
         bool_and(tr.status = 'passed' AND tr.retries = 0) AS clean,
         row_number() OVER (PARTITION BY tr.test_case_id ORDER BY r.created_at DESC, r.id DESC) AS rn
  FROM test_results tr
  JOIN test_runs r ON r.id = tr.run_id
  WHERE tr.test_case_id IS NOT NULL AND tr.status IN ('passed', 'failed', 'flaky', 'blocked')
  GROUP BY tr.test_case_id, r.id, r.created_at
), recovered AS (
  SELECT test_case_id FROM per_run WHERE rn <= 10 GROUP BY test_case_id HAVING count(*) = 10 AND bool_and(clean)
)
UPDATE test_cases c SET flaky_score = 0
FROM recovered x
WHERE x.test_case_id = c.id AND c.flaky_score > 0;
