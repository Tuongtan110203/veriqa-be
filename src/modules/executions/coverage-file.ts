/**
 * Reads a `veriqa-coverage.json` attachment: which application files one test ran through. Accepts a list
 * of paths, `{ "files": [...] }`, or Istanbul's coverage object (files with at least one statement run).
 */
export const COVERAGE_FILE = /^veriqa-coverage.*\.json$/i;

const MAX_PATHS = 2000;
const MAX_PATH_LENGTH = 500;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const ran = (entry: unknown) =>
  isObject(entry) &&
  isObject(entry.s) &&
  Object.values(entry.s).some((n) => typeof n === 'number' && n > 0);

export function coveredPaths(content: Buffer): string[] {
  let json: unknown;
  try {
    json = JSON.parse(content.toString('utf8'));
  } catch {
    return [];
  }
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
