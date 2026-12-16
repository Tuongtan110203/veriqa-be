-- Convert legacy sequential test_cases.number (< 100000) to unique 6-digit random numbers (100000..999999)
-- and sync test_results.case_code for linked test cases.
DO $$
DECLARE
  rec RECORD;
  candidate INTEGER;
BEGIN
  FOR rec IN
    SELECT id, project_id
    FROM test_cases
    WHERE number < 100000
    ORDER BY created_at, id
  LOOP
    LOOP
      candidate := floor(random() * 900000 + 100000)::integer;
      EXIT WHEN NOT EXISTS (
        SELECT 1
        FROM test_cases
        WHERE project_id = rec.project_id
          AND number = candidate
      );
    END LOOP;

    UPDATE test_cases
    SET number = candidate
    WHERE id = rec.id;
  END LOOP;
END $$;

UPDATE test_results tr
SET case_code = p.key || tc.number
FROM test_cases tc
JOIN projects p ON p.id = tc.project_id
WHERE tr.test_case_id = tc.id
  AND tr.case_code IS DISTINCT FROM (p.key || tc.number);
