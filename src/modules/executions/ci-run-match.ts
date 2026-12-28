import type { GithubWorkflowRun } from './github-ci-client';

export interface OpenCiRun {
  id: string;
  status: string;
  branch: string | null;
  ciUrl: string | null;
  createdAt: string;
}

/** How far GitHub's creation time may be from ours for a run Veriqa asked for. */
const EARLIER_MS = 60_000;
const LATER_MS = 2 * 60_000;

/**
 * Finds the GitHub run behind each open Veriqa run. A run the reporter answered carries its address. GitHub does not
 * say which run a dispatch started, so a queued one is paired by branch and time, oldest first, with a dispatched run
 * no other Veriqa run belongs to (`takenUrls`).
 */
export function matchCiRuns(
  open: OpenCiRun[],
  github: GithubWorkflowRun[],
  takenUrls: string[],
): Map<string, GithubWorkflowRun> {
  const pairs = new Map<string, GithubWorkflowRun>();
  const taken = new Set(takenUrls);
  for (const run of open) {
    const known = github.find((g) => g.url === run.ciUrl);
    if (known) {
      pairs.set(run.id, known);
      taken.add(known.url);
    }
  }

  const time = (at: string) => new Date(at).getTime();
  const oldestFirst = <T extends { createdAt: string }>(rows: T[]) =>
    [...rows].sort((a, b) => time(a.createdAt) - time(b.createdAt));
  const dispatched = oldestFirst(
    github.filter((g) => g.event === 'workflow_dispatch'),
  );
  for (const run of oldestFirst(open)) {
    if (run.status !== 'queued' || pairs.has(run.id)) continue;
    const asked = time(run.createdAt);
    const match = dispatched.find(
      (g) =>
        !taken.has(g.url) &&
        g.branch === run.branch &&
        time(g.createdAt) >= asked - EARLIER_MS &&
        time(g.createdAt) <= asked + LATER_MS,
    );
    if (!match) continue;
    pairs.set(run.id, match);
    taken.add(match.url);
  }
  return pairs;
}

/**
 * How a Veriqa run ends when GitHub is done with it and the reporter never closed it.
 * null: GitHub is not done; undefined: decided by the results that arrived.
 */
export function endedAs(
  run: Pick<OpenCiRun, 'status'>,
  github: Pick<GithubWorkflowRun, 'status' | 'conclusion'>,
): 'failed' | 'cancelled' | undefined | null {
  if (github.status !== 'completed') return null;
  switch (github.conclusion) {
    case 'failure':
    case 'timed_out':
    case 'startup_failure':
      return 'failed';
    case 'success':
      // green without a single result: the reporter is not set up, nothing was tested as far as we know
      return run.status === 'queued' ? 'cancelled' : undefined;
    default:
      return 'cancelled';
  }
}
