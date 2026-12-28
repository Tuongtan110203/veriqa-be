import {
  endedAs,
  matchCiRuns,
  type OpenCiRun,
} from '../src/modules/executions/ci-run-match';
import type { GithubWorkflowRun } from '../src/modules/executions/github-ci-client';

const T0 = Date.parse('2026-12-28T07:30:00Z');
const at = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();

const open = (id: string, over: Partial<OpenCiRun> = {}): OpenCiRun => ({
  id,
  status: 'queued',
  branch: 'main',
  ciUrl: 'https://github.com/acme/web/actions',
  createdAt: at(0),
  ...over,
});
const github = (
  id: number,
  over: Partial<GithubWorkflowRun> = {},
): GithubWorkflowRun => ({
  id,
  event: 'workflow_dispatch',
  runNumber: id,
  name: 'Playwright',
  status: 'completed',
  conclusion: 'cancelled',
  branch: 'main',
  commitSha: 'abc',
  url: `https://github.com/acme/web/actions/runs/${id}`,
  createdAt: at(0),
  updatedAt: at(30),
  ...over,
});
const pairs = (o: OpenCiRun[], g: GithubWorkflowRun[], taken: string[] = []) =>
  Object.fromEntries([...matchCiRuns(o, g, taken)].map(([k, v]) => [k, v.id]));

describe('matching Veriqa runs with GitHub runs', () => {
  it.each([
    [-61, false],
    [-60, true],
    [0, true],
    [120, true],
    [121, false],
  ])('a dispatch %i s from the request: %s', (seconds, found) => {
    expect(pairs([open('a')], [github(1, { createdAt: at(seconds) })])).toEqual(
      found ? { a: 1 } : {},
    );
  });

  it('ignores other branches, other events and runs that belong to another run', () => {
    expect(pairs([open('a')], [github(1, { branch: 'dev' })])).toEqual({});
    expect(pairs([open('a')], [github(1, { event: 'push' })])).toEqual({});
    expect(pairs([open('a')], [github(1)], [github(1).url])).toEqual({});
  });

  it('pairs several requests in the order they were made', () => {
    expect(
      pairs(
        [open('b', { createdAt: at(10) }), open('a')],
        [github(2, { createdAt: at(11) }), github(1, { createdAt: at(1) })],
      ),
    ).toEqual({ a: 1, b: 2 });
  });

  it('finds a running one by its address only', () => {
    const running = { status: 'running', createdAt: at(9999) };
    expect(
      pairs(
        [open('a', { ...running, ciUrl: github(1).url })],
        [github(1)],
        [github(1).url],
      ),
    ).toEqual({ a: 1 });
    expect(pairs([open('a', { status: 'running' })], [github(1)])).toEqual({});
  });
});

describe('how a run ends', () => {
  it.each([
    ['queued', 'in_progress', null, null],
    ['running', 'queued', null, null],
    ['queued', 'completed', 'cancelled', 'cancelled'],
    ['running', 'completed', 'cancelled', 'cancelled'],
    ['queued', 'completed', 'failure', 'failed'],
    ['running', 'completed', 'timed_out', 'failed'],
    ['queued', 'completed', 'startup_failure', 'failed'],
    ['queued', 'completed', 'success', 'cancelled'],
    ['running', 'completed', 'success', undefined],
    ['queued', 'completed', 'skipped', 'cancelled'],
  ])('%s + %s/%s → %s', (status, ghStatus, conclusion, expected) => {
    expect(endedAs({ status }, { status: ghStatus, conclusion })).toBe(
      expected,
    );
  });
});
