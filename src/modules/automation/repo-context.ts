import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import type { GithubRepoClient, RepoRef } from './github-repo-client';

/** What the AI gets to see of a repository, and what it may write there. */

const MAX_FILES = 24;
const MAX_FILE_CHARS = 20_000;
const MAX_TOTAL_CHARS = 90_000;
const MAX_FILE_BYTES = 80_000;
const EXAMPLE_SPECS = 3;

export type RepoFile = { path: string; size: number };

export type ContextFile = {
  path: string;
  content: string;
  /** the AI saw the whole, unaltered file, so it may send back a new version */
  editable: boolean;
};

export type RepoContext = {
  /** folder of playwright.config ('' = repository root) */
  root: string;
  testDir: string;
  files: ContextFile[];
  /** every path of the repository */
  paths: Set<string>;
  /** folders that already hold page objects, fixtures or helpers */
  supportDirs: Set<string>;
};

export const contentHash = (text: string) =>
  createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');

// build output, dependencies and dot folders (.git, .github, .auth …)
const IGNORED =
  /(^|\/)(node_modules|dist|build|out|coverage|test-results|playwright-report|blob-report|\.[^/]*)(\/|$)/;
const CODE = /\.(ts|js|mjs|cjs)$/;
const SPEC = /\.(spec|test)\.(ts|js)$/;
const CONFIG = /(^|\/)playwright[^/]*\.config\.(ts|js|mjs)$/;
const SUPPORT =
  /(^|\/)(pages?|page[-_]?objects?|pom|screens|components|fixtures?|helpers?|utils?|support|test[-_]?data)\/|\.(page|po|fixture|helper|setup)\.(ts|js)$|Page\.(ts|js)$/i;

export const isSupportPath = (p: string) =>
  CODE.test(p) &&
  !SPEC.test(p) &&
  !/\.config\./.test(p) &&
  !IGNORED.test(p) &&
  SUPPORT.test(p);

const dirOf = (p: string) => {
  const d = posix.dirname(p);
  return d === '.' ? '' : d;
};
const inside = (p: string, dir: string) => !dir || p.startsWith(`${dir}/`);

/** The layout of the repository, from the file list alone. */
export function layoutOf(tree: RepoFile[]) {
  const files = tree.filter((f) => !IGNORED.test(f.path));
  const config = files
    .filter((f) => CONFIG.test(f.path))
    .sort(
      (a, b) =>
        a.path.split('/').length - b.path.split('/').length ||
        a.path.localeCompare(b.path),
    )[0];
  const root = config ? dirOf(config.path) : '';
  const mine = files.filter((f) => inside(f.path, root));
  const specs = mine.filter((f) => SPEC.test(f.path));
  const support = mine.filter((f) => isSupportPath(f.path));
  return { config, root, mine, specs, support };
}

/** Where specs live: playwright.config's testDir, else the folder most specs are in. */
export function testDirOf(
  root: string,
  config: string | undefined,
  specs: RepoFile[],
) {
  const declared = config && /testDir\s*:\s*['"`]([^'"`]+)['"`]/.exec(config);
  if (declared) {
    const dir = posix.join(root || '.', declared[1]);
    return dir === '.' ? root : dir.replace(/\/$/, '');
  }
  const count = new Map<string, number>();
  for (const s of specs) {
    const top = s.path.slice(root ? root.length + 1 : 0).split('/');
    const dir = posix.join(root, top.length > 1 ? top[0] : '');
    count.set(dir, (count.get(dir) ?? 0) + 1);
  }
  const best = [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
  return best === undefined
    ? posix.join(root, 'tests')
    : best === '.'
      ? ''
      : best;
}

const words = (text: string) =>
  new Set(
    text
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3),
  );

/** Files whose name shares words with the test cases come first, shallow ones before deep ones. */
function byRelevance(files: RepoFile[], wanted: Set<string>) {
  const score = (p: string) =>
    [...words(p)].filter((w) => wanted.has(w)).length;
  return [...files].sort(
    (a, b) =>
      score(b.path) - score(a.path) ||
      a.path.split('/').length - b.path.split('/').length ||
      a.path.localeCompare(b.path),
  );
}

/** Repository files a source file imports (relative paths and tsconfig aliases). */
export function importsOf(
  file: string,
  content: string,
  paths: Set<string>,
  aliases: [string, string][],
) {
  const out: string[] = [];
  for (const [, spec] of content.matchAll(
    /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"]([^'"\n]+)['"]/g,
  )) {
    let base: string | undefined;
    if (spec.startsWith('.')) base = posix.join(dirOf(file) || '.', spec);
    else {
      const alias = aliases.find(([from]) => spec.startsWith(from));
      if (alias) base = posix.join(alias[1], spec.slice(alias[0].length));
    }
    if (!base) continue;
    const stem = base.replace(/\.(js|mjs|cjs)$/, '');
    const hit = [
      base,
      `${stem}.ts`,
      `${stem}.js`,
      `${stem}/index.ts`,
      `${stem}/index.js`,
    ].find((p) => paths.has(p));
    if (hit) out.push(hit);
  }
  return out;
}

/** "paths" of tsconfig.json as [prefix, folder]; comments and trailing commas are tolerated. */
export function aliasesOf(root: string, tsconfig: string | undefined) {
  if (!tsconfig) return [];
  const block = /"paths"\s*:\s*\{([^}]*)\}/.exec(tsconfig)?.[1] ?? '';
  const baseUrl = /"baseUrl"\s*:\s*"([^"]*)"/.exec(tsconfig)?.[1] ?? '.';
  return [...block.matchAll(/"([^"]+)"\s*:\s*\[\s*"([^"]+)"/g)].map(
    ([, from, to]): [string, string] => [
      from.replace(/\*$/, ''),
      posix.join(root || '.', baseUrl, to.replace(/\*$/, '')),
    ],
  );
}

const SECRET =
  /((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)\w*['"]?\s*(?:\?\?|\|\||[:=])\s*)(['"`])((?:(?!\2)[^\n]){4,})\2/gi;

/** Hard-coded credentials never leave the repository. */
export const redact = (content: string) => content.replace(SECRET, '$1$2***$2');

/**
 * Reads the config, a few specs close to the cases, everything those import (page objects, fixtures),
 * then more support files while there is room.
 */
export async function readRepoContext(
  github: GithubRepoClient,
  access: RepoRef & { defaultBranch: string },
  caseText: string,
): Promise<RepoContext> {
  const branch = access.defaultBranch;
  const tree = await github.listFiles(access, branch);
  const { config, root, mine, specs, support } = layoutOf(tree);
  const paths = new Set(tree.map((f) => f.path));
  const sizes = new Map(tree.map((f) => [f.path, f.size]));
  const files: ContextFile[] = [];
  const seen = new Set<string>();
  let total = 0;

  const add = async (path: string) => {
    if (seen.has(path) || files.length >= MAX_FILES) return undefined;
    seen.add(path);
    if ((sizes.get(path) ?? Infinity) > MAX_FILE_BYTES) return undefined;
    const raw = await github.readFile(access, path, branch);
    if (raw === null) return undefined;
    const clean = redact(raw);
    const content = clean.slice(0, MAX_FILE_CHARS);
    if (total + content.length > MAX_TOTAL_CHARS) return undefined;
    total += content.length;
    files.push({ path, content, editable: content === raw });
    return raw;
  };

  const near = (name: string) =>
    [posix.join(root, name), name].find((p) => paths.has(p));
  const configText = config ? await add(config.path) : undefined;
  const pkg = near('package.json');
  if (pkg) await add(pkg);
  const tsconfig = near('tsconfig.json');
  const aliases = aliasesOf(root, tsconfig ? await add(tsconfig) : undefined);

  const wanted = words(caseText);
  const queue: string[] = byRelevance(specs, wanted)
    .slice(0, EXAMPLE_SPECS)
    .map((f) => f.path);
  const known = new Set(mine.map((f) => f.path));
  for (let i = 0; i < queue.length; i++) {
    const raw = await add(queue[i]);
    if (raw === undefined) continue;
    queue.push(
      ...importsOf(queue[i], raw, paths, aliases).filter(
        (p) => known.has(p) && CODE.test(p) && !queue.includes(p),
      ),
    );
  }
  for (const f of byRelevance(support, wanted)) await add(f.path);

  return {
    root,
    testDir: testDirOf(root, configText, specs),
    files,
    paths,
    supportDirs: new Set(support.map((f) => dirOf(f.path))),
  };
}

const SAFE_FILE =
  /^(?:[A-Za-z0-9_@-][A-Za-z0-9_.@-]*\/)*[A-Za-z0-9_@-][A-Za-z0-9_.@-]*\.(?:ts|js)$/;

/**
 * Whether the AI's page object / fixture may go into the pull request: only support code, never app
 * source or config; an existing file only when the AI saw all of it.
 */
export function mayWrite(ctx: RepoContext, path: string) {
  if (!SAFE_FILE.test(path) || !isSupportPath(path) || !inside(path, ctx.root))
    return false;
  if (ctx.paths.has(path))
    return ctx.files.some((f) => f.path === path && f.editable);
  const dir = dirOf(path);
  return [...ctx.supportDirs, ctx.testDir].some(
    (d) => d === dir || (!!d && dir.startsWith(`${d}/`)),
  );
}
