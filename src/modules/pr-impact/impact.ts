/**
 * Which tests a pull request may affect, and how risky it is. Pure functions, no I/O.
 *
 * Without code coverage Veriqa cannot know which test touches which line, so it reasons from names: the
 * folders and files a PR changes against the modules, suites, tags and titles of the test cases, plus the
 * scripts that were written for them. Every conclusion carries the reason, so a person can judge it.
 */

export type ChangedFile = {
  /** the unified diff, when GitHub sends one */
  patch?: string;
  path: string;
  additions: number;
  deletions: number;
  status: string;
};

export type CaseInfo = {
  id: string;
  code: string;
  title: string;
  module: string | null;
  suite: string | null;
  tags: string[];
  automated: boolean;
  lastResult: string;
  quarantined: boolean;
};

export type ScriptInfo = { path: string; caseIds: string[] };

export type Impacted = {
  caseId: string;
  area: string;
  kind: 'direct' | 'indirect';
  reason: string;
};

export type Analysis = {
  areas: { id: string; label: string; tests: number }[];
  files: {
    path: string;
    additions: number;
    deletions: number;
    areas: string[];
    covered: boolean;
  }[];
  impacted: Impacted[];
  score: number;
  level: 'low' | 'medium' | 'high';
  factors: { label: string; weight: number }[];
};

// words that say nothing about what a file is about
const STOP = new Set([
  'src',
  'app',
  'apps',
  'lib',
  'libs',
  'main',
  'index',
  'common',
  'utils',
  'util',
  'helpers',
  'helper',
  'shared',
  'core',
  'test',
  'tests',
  'spec',
  'specs',
  'dist',
  'build',
  'java',
  'com',
  'org',
  'the',
  'and',
  'for',
  'with',
  'new',
  'old',
  'type',
  'types',
  'dto',
  'module',
  'modules',
  'service',
  'services',
  'controller',
  'controllers',
  'repository',
  'component',
  'components',
  'page',
  'pages',
  'view',
  'views',
  'model',
  'models',
  'file',
  'files',
  'data',
  'base',
  'verify',
  'check',
  'should',
  'when',
  'user',
  'users',
]);
// folders that group code without naming a feature
// identifiers every program has, and words every test title has
const NOISE = new Set([
  'const',
  'function',
  'return',
  'export',
  'import',
  'from',
  'class',
  'interface',
  'number',
  'string',
  'boolean',
  'void',
  'null',
  'undefined',
  'true',
  'false',
  'async',
  'await',
  'this',
  'else',
  'let',
  'var',
  'default',
  'public',
  'private',
  'valid',
  'invalid',
  'error',
  'message',
  'form',
  'field',
  'click',
  'button',
  'text',
  'value',
  'result',
  'case',
]);

/** The words in what a diff adds and removes: function and variable names, constants, messages. */
export function diffWords(patch: string | undefined): Set<string> {
  const out = new Set<string>();
  if (!patch) return out;
  for (const line of patch.split('\n')) {
    if (!/^[+-]/.test(line) || /^(\+\+\+|---)/.test(line)) continue;
    for (const id of line.slice(1).match(/[A-Za-z_][A-Za-z0-9_]{2,}/g) ?? [])
      for (const w of words(id)) if (!NOISE.has(w)) out.add(w);
    if (out.size > 400) break;
  }
  return out;
}

const ROOTS = new Set([
  'src',
  'app',
  'apps',
  'lib',
  'libs',
  'packages',
  'modules',
  'source',
  'main',
  'java',
  'server',
  'client',
  'web',
  'api',
  // a spec belongs to the feature it tests, so the test folders are not a feature
  'test',
  'tests',
  'spec',
  'specs',
  'e2e',
  '__tests__',
  'cypress',
  'playwright',
]);

export const words = (text: string): string[] =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w))
    .map(stem);

/** "payments" and "payment" are the same word. */
function stem(w: string) {
  return w.length > 4 && w.endsWith('ies')
    ? `${w.slice(0, -3)}y`
    : w.length > 3 && w.endsWith('s') && !w.endsWith('ss')
      ? w.slice(0, -1)
      : w;
}

const TEST_FILE =
  /(^|\/)(tests?|specs?|e2e|__tests__|cypress|playwright)\/|\.(spec|test)\.[jt]sx?$/i;
/** Files a package manager writes: thousands of lines for one version bump, none of them read by a person. */
const LOCK_FILE =
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|deno\.lock|Cargo\.lock|poetry\.lock|Pipfile\.lock|uv\.lock|composer\.lock|Gemfile\.lock|go\.sum|packages\.lock\.json|gradle\.lockfile|Podfile\.lock|pubspec\.lock|mix\.lock)$/i;
const CONFIG_FILE =
  /(^|\/)(package\.json|Dockerfile|docker-compose[^/]*|\.env[^/]*|tsconfig[^/]*\.json|[^/]*\.config\.[cm]?[jt]s|Makefile|\.gitlab-ci\.yml)$|(^|\/)\.github\//i;
const configLike = (p: string) => CONFIG_FILE.test(p) || LOCK_FILE.test(p);
export const isLockFile = (p: string) => LOCK_FILE.test(p);
const SENSITIVE =
  /(auth|login|signin|session|password|permission|payment|billing|checkout|invoice|transfer|security|crypto|token|migration|schema|webhook)/i;
const DOCS = /\.(md|mdx|txt|png|jpe?g|svg|gif)$/i;

/** "auth" (a folder) and "authentication" (a module name) are the same thing; short words must match exactly. */
function sameWord(a: string, b: string) {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 4 && long.startsWith(short);
}
const has = (set: Set<string>, word: string) =>
  set.has(word) || [...set].some((w) => sameWord(w, word));

export const isTestFile = (p: string) => TEST_FILE.test(p);
export const isDocFile = (p: string) => DOCS.test(p);

/** What a changed file is, to know whether it needs a test of its own. */
export const kindOf = (p: string) =>
  TEST_FILE.test(p)
    ? ('test' as const)
    : configLike(p)
      ? ('config' as const)
      : DOCS.test(p)
        ? ('docs' as const)
        : ('source' as const);
export const isConfigFile = (p: string) => configLike(p);

/** The feature a file belongs to: its first folder that is not just a code root. */
export function areaOf(path: string): string {
  const parts = path.split('/');
  const dirs = parts.slice(0, -1).filter((d) => !ROOTS.has(d.toLowerCase()));
  if (dirs.length) return dirs[0].toLowerCase();
  const base = words(parts[parts.length - 1].replace(/\.[^.]+$/, ''))[0];
  return base ?? 'root';
}

export const levelOf = (score: number): Analysis['level'] =>
  score >= 65 ? 'high' : score >= 35 ? 'medium' : 'low';

/**
 * How big the change is, counted by the lines a person wrote: lock files are left out (a dependency bump is
 * already the "dependencies changed" factor, its thousands of generated lines are not extra risk).
 */
export function sizeFactor(
  files: { path: string; additions: number; deletions: number }[],
) {
  const written = files.filter((f) => !LOCK_FILE.test(f.path));
  const lines = written.reduce((n, f) => n + f.additions + f.deletions, 0);
  return {
    label: `${lines} lines changed in ${written.length} file${written.length === 1 ? '' : 's'}${written.length < files.length ? ' (lock files not counted)' : ''}`,
    weight: lines > 600 ? 25 : lines > 200 ? 16 : lines > 50 ? 8 : 0,
  };
}

/** How the reason of a measured match starts; the others are guesses from names. */
export const COVERAGE_REASON = 'coverage: it runs';

export function analyze(
  files: ChangedFile[],
  cases: CaseInfo[],
  scripts: ScriptInfo[],
  /** changed file → test cases that CI saw running it */
  measured: Map<string, string[]> = new Map(),
): Analysis {
  const sources = files.filter(
    (f) => !isTestFile(f.path) && !isConfigFile(f.path) && !DOCS.test(f.path),
  );
  // what a test is about is said by its title; module, suite and tag names would pull in a whole module
  const caseWords = cases.map((c) => ({ c, title: new Set(words(c.title)) }));
  const byId = new Map(cases.map((c) => [c.id, c]));

  const impacted = new Map<string, Impacted>();
  const fileAreas = new Map<string, Set<string>>();
  const covered = new Set<string>();
  const note = (i: Impacted, file: string) => {
    covered.add(file);
    const seen = impacted.get(i.caseId);
    if (!seen || (seen.kind === 'indirect' && i.kind === 'direct'))
      impacted.set(i.caseId, i);
  };

  for (const f of files) {
    const area = areaOf(f.path);
    fileAreas.set(f.path, new Set([area]));
    // a script that was written for test cases and changed in this PR
    const script = scripts.find((s) => s.path === f.path);
    for (const id of script?.caseIds ?? [])
      if (byId.has(id))
        note(
          {
            caseId: id,
            area,
            kind: 'direct',
            reason: `its script ${f.path} changed`,
          },
          f.path,
        );
  }

  // measured by CI, not guessed
  for (const [file, ids] of measured)
    for (const id of ids)
      if (byId.has(id))
        note(
          {
            caseId: id,
            area: areaOf(file),
            kind: 'direct',
            reason: `${COVERAGE_REASON} ${file.split('/').pop()}`,
          },
          file,
        );

  // A test is picked only when the change itself talks about it: the words of the lines a PR adds and
  // removes meet the words of the test. Folders and module names alone do not pick anything. A file whose
  // diff GitHub does not send (binary, huge) can only be judged by its name.
  for (const f of sources) {
    const area = areaOf(f.path);
    const changed = f.patch
      ? diffWords(f.patch)
      : new Set(words(f.path.replace(/\.[^.]+$/, '')));
    for (const { c, title } of caseWords) {
      const shared = [...changed].filter((w) => has(title, w));
      if (shared.length >= 2 || (shared.length === 1 && shared[0].length >= 5))
        note(
          {
            caseId: c.id,
            area,
            kind: 'direct',
            reason: `the change to ${f.path.split('/').pop()} mentions "${shared.slice(0, 3).join('", "')}"`,
          },
          f.path,
        );
    }
  }

  // a test whose code (SD-12) appears in a changed line, in a spec or anywhere else
  for (const f of files) {
    if (!f.patch) continue;
    for (const c of cases)
      if (new RegExp(`(^|[^A-Za-z0-9-])${c.code}(?![0-9])`, 'i').test(f.patch))
        note(
          {
            caseId: c.id,
            area: areaOf(f.path),
            kind: 'direct',
            reason: `${f.path.split('/').pop()} mentions ${c.code}`,
          },
          f.path,
        );
  }

  const list = [...impacted.values()];
  // config files and docs are not a feature of the product
  const areas = [
    ...new Set(
      files
        .filter((f) => kindOf(f.path) !== 'config' && kindOf(f.path) !== 'docs')
        .map((f) => areaOf(f.path)),
    ),
  ].map((id) => ({
    id,
    label: id,
    tests: list.filter((i) => i.area === id).length,
  }));

  // ── risk ──
  const factors: Analysis['factors'] = [];
  const add = (label: string, weight: number) =>
    weight > 0 && factors.push({ label, weight });
  const size = sizeFactor(files);
  add(size.label, size.weight);
  add('Touches many areas', areas.length >= 5 ? 10 : areas.length >= 3 ? 5 : 0);
  const touchy = sources.filter((f) => SENSITIVE.test(f.path));
  add(
    `Sensitive code: ${touchy
      .slice(0, 2)
      .map((f) => f.path.split('/').pop())
      .join(', ')}`,
    touchy.length ? 20 : 0,
  );
  const config = files.filter(
    (f) => isConfigFile(f.path) && !/\.md$/.test(f.path),
  );
  add(
    `Configuration or dependencies changed (${config.length})`,
    config.length ? 10 : 0,
  );
  const gaps = sources.filter((f) => !covered.has(f.path));
  add(
    `${gaps.length} changed file${gaps.length === 1 ? ' has' : 's have'} no matching test`,
    sources.length ? Math.round((gaps.length / sources.length) * 25) : 0,
  );
  const failing = list.filter((i) =>
    ['failed', 'blocked'].includes(byId.get(i.caseId)?.lastResult ?? ''),
  );
  add(
    `${failing.length} affected test${failing.length === 1 ? '' : 's'} failed in the last run`,
    failing.length ? Math.min(15, 5 + failing.length * 2) : 0,
  );
  const noTests = sources.length > 0 && !files.some((f) => isTestFile(f.path));
  add('Source changed without any test change', noTests ? 8 : 0);
  const score = Math.min(
    100,
    factors.reduce((n, f) => n + f.weight, 0),
  );

  return {
    areas,
    files: files.map((f) => ({
      path: f.path,
      additions: f.additions,
      deletions: f.deletions,
      areas: [...(fileAreas.get(f.path) ?? [])],
      // tests, docs and config need no test of their own
      covered:
        covered.has(f.path) ||
        isTestFile(f.path) ||
        isConfigFile(f.path) ||
        DOCS.test(f.path),
    })),
    impacted: list,
    score,
    level: levelOf(score),
    factors: factors.length
      ? factors
      : [{ label: 'Small, low-risk change', weight: 0 }],
  };
}

/**
 * Re-judges which changed files have a test once the AI has said what each change is and which tests check it:
 * a file is covered when every change that comes from it has at least one test. Files no change mentions
 * need nothing. The gap factor and the score follow.
 */
export function withCoverage(
  a: Analysis,
  changes: { files: string[]; covered: unknown[] }[],
  measured: ReadonlyMap<string, unknown> = new Map(),
): Analysis {
  const base = (p: string) => p.split('/').pop()!;
  const from = (p: string) =>
    changes.filter((c) => c.files.some((x) => x === p || base(x) === base(p)));
  const files = a.files.map((f) => {
    if (kindOf(f.path) !== 'source' || measured.has(f.path))
      return { ...f, covered: true };
    const mine = from(f.path);
    return { ...f, covered: mine.every((c) => c.covered.length > 0) };
  });
  const sources = files.filter((f) => kindOf(f.path) === 'source');
  const gaps = sources.filter((f) => !f.covered).length;
  const factors = a.factors.filter(
    (f) => !/no matching test/.test(f.label) && f.weight > 0,
  );
  if (gaps)
    factors.push({
      label: `${gaps} changed file${gaps === 1 ? ' has' : 's have'} no matching test`,
      weight: Math.round((gaps / sources.length) * 25),
    });
  const score = Math.min(
    100,
    factors.reduce((n, f) => n + f.weight, 0),
  );
  return {
    ...a,
    files,
    factors: factors.length
      ? factors
      : [{ label: 'Small, low-risk change', weight: 0 }],
    score,
    level: levelOf(score),
  };
}

/**
 * The risk of a pull request from what the analysis finally kept: its files (with whether each has a test),
 * the tests it selected and what the graph of repositories adds. Every factor speaks of that final list, so a
 * test dropped along the way (a rough match the AI did not confirm) never shows up in the reasons.
 */
export function riskOf(
  files: {
    path: string;
    additions: number;
    deletions: number;
    covered: boolean;
  }[],
  /** the tests to run (likely affected), with their last result */
  tests: { lastResult: string }[],
  extra: { label: string; weight: number }[] = [],
  /** testsHere: the tests live in this pull request's repository, so it could have changed them */
  opts: { testsHere: boolean } = { testsHere: true },
): Pick<Analysis, 'factors' | 'score' | 'level'> {
  const sources = files.filter((f) => kindOf(f.path) === 'source');
  const factors: Analysis['factors'] = [];
  const add = (label: string, weight: number) =>
    weight > 0 && factors.push({ label, weight });
  const size = sizeFactor(files);
  add(size.label, size.weight);
  const areas = new Set(
    files
      .filter((f) => kindOf(f.path) !== 'config' && kindOf(f.path) !== 'docs')
      .map((f) => areaOf(f.path)),
  );
  add('Touches many areas', areas.size >= 5 ? 10 : areas.size >= 3 ? 5 : 0);
  const touchy = sources.filter((f) => SENSITIVE.test(f.path));
  add(
    `Sensitive code: ${touchy
      .slice(0, 2)
      .map((f) => f.path.split('/').pop())
      .join(', ')}`,
    touchy.length ? 20 : 0,
  );
  const config = files.filter(
    (f) => isConfigFile(f.path) && !/\.md$/.test(f.path),
  );
  add(
    `Configuration or dependencies changed (${config.length})`,
    config.length ? 10 : 0,
  );
  const gaps = sources.filter((f) => !f.covered).length;
  add(
    `${gaps} changed file${gaps === 1 ? ' has' : 's have'} no matching test`,
    sources.length ? Math.round((gaps / sources.length) * 25) : 0,
  );
  const failing = tests.filter((x) =>
    ['failed', 'blocked'].includes(x.lastResult),
  ).length;
  add(
    `${failing} affected test${failing === 1 ? '' : 's'} failed in the last run`,
    failing ? Math.min(15, 5 + failing * 2) : 0,
  );
  // tests kept in another repository can never be part of this pull request: not a sign of risk then
  const noTests =
    opts.testsHere &&
    sources.length > 0 &&
    !files.some((f) => isTestFile(f.path));
  add('Source changed without any test change', noTests ? 8 : 0);
  for (const f of extra) add(f.label, f.weight);
  const score = Math.min(
    100,
    factors.reduce((n, f) => n + f.weight, 0),
  );
  return {
    factors: factors.length
      ? factors
      : [{ label: 'Small, low-risk change', weight: 0 }],
    score,
    level: levelOf(score),
  };
}

/**
 * Which changed files have a test once a change gained one: a file stays covered, and becomes covered when
 * every change that comes from it has at least one test.
 */
export function coverFiles<F extends { path: string; covered: boolean }>(
  files: F[],
  changes: { files: string[]; covered: unknown[] }[],
): F[] {
  const base = (p: string) => p.split('/').pop()!;
  return files.map((f) => {
    if (f.covered || kindOf(f.path) !== 'source') return f;
    const mine = changes.filter((c) =>
      c.files.some((x) => x === f.path || base(x) === base(f.path)),
    );
    return mine.length && mine.every((c) => c.covered.length > 0)
      ? { ...f, covered: true }
      : f;
  });
}
