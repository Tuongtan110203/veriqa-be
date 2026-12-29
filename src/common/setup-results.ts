import { type SQL, sql } from 'drizzle-orm';

/**
 * A step CI runs before (or after) the tests: Playwright reports each one like a test. Told by the name of its file,
 * `auth.setup.ts`; with a test case of its own it counts as a test. Keep in step with migration 0054.
 */
const setup = (results: string) =>
  `${results}.test_case_id is null and ${results}.file_path ~* '\\.(setup|teardown)\\.[cm]?[jt]sx?$'`;

/** Never null, so it can be negated. */
export const isSetup: SQL<boolean> = sql.raw(
  `((${setup('"test_results"')}) is true)`,
) as SQL<boolean>;

type Counter = 'passed' | 'failed' | 'flaky' | 'blocked' | 'skipped';

/** A counter of a run without its setup steps. `run`: how the query calls test_runs. */
export const testsOnly = (counter: Counter, run = '"test_runs"'): SQL =>
  sql.raw(
    `(${run}.${counter} - (select count(*) from test_results s where s.run_id = ${run}.id and s.status = '${counter}'` +
      // quarantined results are in no counter (skipped ones are)
      `${counter === 'skipped' ? '' : ' and not s.quarantined'} and ${setup('s')}))`,
  );
