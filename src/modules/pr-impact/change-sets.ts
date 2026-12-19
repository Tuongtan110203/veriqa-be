/**
 * Change sets and contract paths. Pure functions, no I/O.
 *
 * Pull requests of several repositories belong together when they share a branch name or a ticket key
 * (ABC-123) — the way teams name one change made across repositories. Generic branch names (develop,
 * release/…) and bare issue numbers (#12, numbered per repository) never join anything.
 */

const GENERIC_BRANCH =
  /^(main|master|develop|development|dev|staging|stage|production|prod|trunk|next|test|tests|qa|uat|fix|bugfix|hotfix|feature|feat|update|updates|changes|wip|patch|release(\/.*)?|patch-\d+|dependabot\/.*|renovate\/.*)$/i;
/** In a title a ticket key is written in capitals, the way trackers print it: VQA-123. */
const TITLE_TICKET = /\b([A-Z][A-Z0-9]{1,9})-(\d{1,7})\b/g;
/** In a branch it is often lower case; a short project key only, so "password-10" is not a ticket. */
const BRANCH_TICKET =
  /(?:^|[/_-])([A-Za-z][A-Za-z0-9]{1,4})-(\d{1,7})(?=$|[/_-])/g;
/** words that look like a ticket key but are not one */
const NOT_TICKET =
  /^(UTF|ISO|SHA|MD|RFC|HTTP|TLS|SSL|ES|V|CVE|FIX|FEAT|BUG|ISSUE|PR|STEP|PART|PHASE|ITEM|TEST|TESTS|PATCH|NODE|JAVA|PY|IE|WIN|ARM|X|API|DB|UI|UX|PAGE|TAB|LEVEL|TOP|DAY|DAYS|WEEK|TODO|WIP)$/i;

export const isGenericBranch = (branch: string) =>
  GENERIC_BRANCH.test(branch.trim());

/** What may tie a pull request to others: its branch name, and the ticket keys in its branch and title. */
export function changeKeys(pr: { branch: string; title: string }): string[] {
  const keys = new Set<string>();
  const branch = pr.branch.trim().toLowerCase();
  if (branch && !isGenericBranch(branch)) keys.add(`branch:${branch}`);
  const found = [
    ...pr.branch.matchAll(BRANCH_TICKET),
    ...pr.title.matchAll(TITLE_TICKET),
  ];
  for (const [, project, number] of found)
    // a ticket key has letters before the dash and is not a version, a standard or a common word
    if (!NOT_TICKET.test(project))
      keys.add(`ticket:${project.toUpperCase()}-${Number(number)}`);
  return [...keys];
}

export type GroupInput = {
  id: string;
  repo: string;
  branch: string;
  title: string;
  state: string;
  changeSetId: string | null;
  manual: boolean;
};

export type GroupPlan = {
  /** pull request → change set it should join (an existing id, or 'new:<key>') */
  join: Map<string, string>;
};

/**
 * Where each open pull request that no person placed should go. Membership sticks: a pull request already in a
 * change set stays, and its keys can bring others in. A new change set needs two pull requests of two
 * repositories sharing a key.
 */
export function planGroups(prs: GroupInput[]): GroupPlan {
  const join = new Map<string, string>();
  const keysOf = new Map(prs.map((p) => [p.id, changeKeys(p)]));
  // existing change sets and the keys their members carry
  const setKeys = new Map<string, Set<string>>();
  for (const p of prs)
    if (p.changeSetId) {
      const s = setKeys.get(p.changeSetId) ?? new Set<string>();
      for (const k of keysOf.get(p.id)!) s.add(k);
      setKeys.set(p.changeSetId, s);
    }
  const free = prs.filter(
    (p) => p.state === 'open' && !p.manual && !p.changeSetId,
  );
  // 1. into an existing change set that shares a key
  for (const p of free)
    for (const [setId, keys] of setKeys)
      if (keysOf.get(p.id)!.some((k) => keys.has(k))) {
        join.set(p.id, setId);
        for (const k of keysOf.get(p.id)!) keys.add(k);
        break;
      }
  // 2. new change sets among the ones left: a shared key across two repositories
  const left = free.filter((p) => !join.has(p.id));
  const byKey = new Map<string, GroupInput[]>();
  for (const p of left)
    for (const k of keysOf.get(p.id)!)
      byKey.set(k, [...(byKey.get(k) ?? []), p]);
  // branch keys first: they are the stronger tie
  const ordered = [...byKey].sort(
    ([a], [b]) =>
      Number(b.startsWith('branch:')) - Number(a.startsWith('branch:')),
  );
  for (const [key, members] of ordered) {
    const open = members.filter((p) => !join.has(p.id));
    if (new Set(open.map((p) => p.repo.toLowerCase())).size < 2) continue;
    for (const p of open) join.set(p.id, `new:${key}`);
  }
  return { join };
}

/** Glob → RegExp: `**` any folders, `*` any characters but "/", `?` one character. */
export function globToRegExp(glob: string): RegExp {
  let out = '';
  const g = glob.trim().replace(/^\.?\//, '');
  for (let i = 0; i < g.length; i++) {
    const ch = g[i];
    if (ch === '*' && g[i + 1] === '*') {
      // "**/" matches zero or more folders
      if (g[i + 2] === '/') {
        out += '(?:.*/)?';
        i += 2;
      } else {
        out += '.*';
        i += 1;
      }
    } else if (ch === '*') out += '[^/]*';
    else if (ch === '?') out += '[^/]';
    else out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  // a folder pattern ("src/dto/") covers what is inside it
  if (g.endsWith('/')) out += '.*';
  return new RegExp(`^${out}$`);
}

/** Does a file (relative to the repository) match one of a service's contract paths (relative to its folder)? */
export function matchesContract(
  path: string,
  pathPrefix: string,
  patterns: string[],
): boolean {
  if (!patterns.length) return false;
  if (pathPrefix && !path.startsWith(pathPrefix)) return false;
  const inside = path.slice(pathPrefix.length);
  return patterns.some((p) => globToRegExp(p).test(inside));
}

/** Starting points people can pick for common kinds of projects. */
export const CONTRACT_PRESETS: Record<string, string[]> = {
  nestjs: ['src/**/dto/**', 'src/**/*.dto.ts', 'src/**/*.controller.ts'],
  nextjs: ['app/api/**', 'pages/api/**', 'lib/api/**'],
  express: ['src/routes/**', 'src/api/**'],
  spring: ['src/main/java/**/dto/**', 'src/main/java/**/api/**'],
  dotnet: ['**/Contracts/**', '**/Dtos/**'],
};
