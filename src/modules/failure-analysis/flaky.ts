/** Rules about flaky tests, without a database. */

/** How far back the flaky score looks. */
export const HISTORY_RUNS = 20;
/** This many clean passes in a row and a test counts as stable again. */
export const STABLE_AFTER = 10;
/** A quarantine older than this is brought up again: it was meant to be a pause. */
export const QUARANTINE_REMINDER_DAYS = 14;

/** What a test did in one run. */
export type RunOutcome = {
  status: 'passed' | 'failed' | 'flaky';
  retries: number;
};

export const FLAKY_CAUSES = [
  'missing_wait',
  'shared_data',
  'test_order',
  'unstable_locator',
  'slow_network',
  'environment',
  'product_bug',
  'unknown',
] as const;

/** What the AI found out about a flaky test (`test_cases.flaky_analysis`). */
export type FlakyAnalysis = {
  cause: (typeof FLAKY_CAUSES)[number];
  /** 0–1 */
  confidence: number;
  summary: string;
  evidence: string[];
  fixes: { title: string; detail: string; code?: string }[];
};

/** Clean passes since the last failure or retry; `runs` is newest first. */
export function passStreak(runs: RunOutcome[]): number {
  const broken = runs.findIndex((r) => r.status !== 'passed' || r.retries > 0);
  return broken < 0 ? runs.length : broken;
}

/**
 * How unstable a test is, 0..1, from its last runs (newest first): how often pass and fail take turns, and how often
 * it needed a retry. A test that passed cleanly in its last STABLE_AFTER runs is stable again: 0.
 */
export function computeFlakyScore(runs: RunOutcome[]): number {
  if (passStreak(runs) >= STABLE_AFTER) return 0;
  if (runs.length < 2) {
    if (runs.length === 1 && runs[0].status === 'flaky') return 0.5;
    if (runs.length === 1 && runs[0].retries > 0 && runs[0].status === 'passed')
      return 0.3;
    return 0;
  }

  let transitions = 0;
  let retried = 0;
  runs.forEach((run, i) => {
    if (run.status === 'flaky' || (run.status === 'passed' && run.retries > 0))
      retried++;
    if (
      i > 0 &&
      (runs[i - 1].status === 'passed') !== (run.status === 'passed')
    )
      transitions++;
  });

  const raw =
    (transitions / (runs.length - 1)) * 0.7 + (retried / runs.length) * 0.3;
  return Math.min(1, Math.round(raw * 100) / 100);
}
