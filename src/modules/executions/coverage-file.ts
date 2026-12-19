/**
 * Reads a `veriqa-coverage.json` attachment: which application files one test ran through. Accepts a list
 * of paths, `{ "files": [...] }`, or Istanbul's coverage object (files with at least one statement run).
 * With several repositories (microservices) the file says where the paths are:
 * `{ "repo": "acme/payment", "files": [...] }`, or `{ "repos": { "acme/payment": [...], "order": {...} } }`,
 * where a key is a repository (owner/name) or a service name of the project.
 */
export const COVERAGE_FILE = /^veriqa-coverage.*\.json$/i;

const MAX_PATHS = 2000;
const MAX_PATH_LENGTH = 500;
const MAX_REPOS = 30;
const REPO_KEY = /^[a-z0-9_.-]{1,100}(\/[a-z0-9_.-]{1,100})?$/;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const ran = (entry: unknown) =>
  isObject(entry) &&
  isObject(entry.s) &&
  Object.values(entry.s).some((n) => typeof n === 'number' && n > 0);

const repoKey = (v: unknown) =>
  typeof v === 'string' && REPO_KEY.test(v.trim().toLowerCase())
    ? v.trim().toLowerCase()
    : null;

/** The paths of each repository the file names; repo '' = the file does not say which repository. */
export function coveredByRepo(
  content: Buffer,
): { repo: string; paths: string[] }[] {
  let json: unknown;
  try {
    json = JSON.parse(content.toString('utf8'));
  } catch {
    return [];
  }
  if (isObject(json) && isObject(json.repos)) {
    const out: { repo: string; paths: string[] }[] = [];
    let left = MAX_PATHS;
    for (const [name, list] of Object.entries(json.repos).slice(0, MAX_REPOS)) {
      const repo = repoKey(name);
      const paths = repo ? pathsOf(list).slice(0, left) : [];
      if (repo && paths.length) {
        out.push({ repo, paths });
        left -= paths.length;
      }
    }
    return out;
  }
  const repo = isObject(json) ? (repoKey(json.repo) ?? '') : '';
  const paths = pathsOf(json);
  return paths.length ? [{ repo, paths }] : [];
}

/** Every path of the file, whatever repository it is in. */
export function coveredPaths(content: Buffer): string[] {
  return [...new Set(coveredByRepo(content).flatMap((g) => g.paths))].slice(
    0,
    MAX_PATHS,
  );
}

function pathsOf(json: unknown): string[] {
  const listed = Array.isArray(json)
    ? (json as unknown[])
    : isObject(json) && Array.isArray(json.files)
      ? (json.files as unknown[])
      : isObject(json)
        ? Object.entries(json)
            .filter(([, entry]) => ran(entry))
            .map(([path]) => path)
        : [];
  const paths = listed
    .filter((p): p is string => typeof p === 'string')
    .map((p) =>
      p
        .trim()
        .replace(/\\/g, '/')
        .replace(/^(\.\/)+/, ''),
    )
    .filter(
      (p) =>
        p.length > 0 &&
        p.length <= MAX_PATH_LENGTH &&
        !p.includes('\0') &&
        !/(^|\/)node_modules\//.test(p),
    );
  return [...new Set(paths)].slice(0, MAX_PATHS);
}

/** Does a path from coverage name this file of the repository? CI usually reports absolute paths. */
export function samePath(reported: string, file: string) {
  if (reported === file) return true;
  if (!reported.endsWith(`/${file}`)) return false;
  // "index.ts" at the root must not match every nested index.ts
  return file.includes('/') || /^(\/|[A-Za-z]:\/)/.test(reported);
}
