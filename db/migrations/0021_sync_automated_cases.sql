-- Sync test_cases.automated = true for cases that already passed in an automated run or have linked scripts
UPDATE test_cases tc
SET automated = true
WHERE tc.automated = false
  AND (
    EXISTS (
      SELECT 1
      FROM test_results tr
      JOIN test_runs r ON r.id = tr.run_id
      WHERE tr.test_case_id = tc.id
        AND r.kind = 'automated'
        AND tr.status = 'passed'
    )
    OR EXISTS (
      SELECT 1
      FROM script_test_cases stc
      WHERE stc.test_case_id = tc.id
    )
  );
