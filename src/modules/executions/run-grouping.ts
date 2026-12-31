/**
 * Where a CI run belongs among the run groups. A group made from a suite or folder is found by the tests that ran;
 * a group made by hand is found by its name, compared with the names of the suites.
 */
export type GroupNode = {
  id: string;
  parentId: string | null;
  name: string;
  suiteId: string | null;
};
export type SuiteNode = { id: string; parentId: string | null; name: string };
/** `n` tests of the run that are in this suite; without a test case only the name the reporter sent is known. */
export type RunTests = {
  suiteId: string | null;
  suiteName: string | null;
  n: number;
};

/** This much of a run has to agree on a place. */
const MOST = 0.8;
const SEP = '\u0000';

/** Splits a path like "Authentication / Login" into normalized segments. */
export const splitPath = (raw: string): string[] =>
  raw
    .split(/[/>]/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

/** Ids from the node itself up to the top. */
export function wayUp(
  nodes: ReadonlyMap<string, { parentId: string | null }>,
  id: string | null,
): string[] {
  const way: string[] = [];
  for (
    let cur = id;
    cur && nodes.has(cur) && !way.includes(cur);
    cur = nodes.get(cur)!.parentId
  )
    way.push(cur);
  return way;
}

/** Names from the top down to each node, normalized. */
function namePaths(nodes: readonly SuiteNode[]): Map<string, string[]> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return new Map(
    nodes.map((n) => [
      n.id,
      wayUp(byId, n.id)
        .reverse()
        .map((id) => byId.get(id)!.name.trim().toLowerCase()),
    ]),
  );
}

/** ["authentication", "authentication - login"] → ["authentication", "login"]. */
const withoutParentPrefix = (segments: string[]): string[] =>
  segments.map((seg, i) => {
    if (i === 0) return seg;
    for (const sep of [' - ', ': ', ' / ', '_']) {
      const prefix = segments[i - 1] + sep;
      const rest = seg.startsWith(prefix) && seg.slice(prefix.length).trim();
      if (rest) return rest;
    }
    return seg;
  });

/** The group at this path, else (`leaf`) the only group with the last name of the path. */
export function groupAtPath(
  groups: readonly GroupNode[],
  segments: string[],
  leaf = true,
): string | null {
  if (!segments.length || !groups.length) return null;
  const paths = namePaths(groups);
  const variants = [segments, withoutParentPrefix(segments)];
  for (const variant of variants) {
    const key = variant.join(SEP);
    const exact = groups.filter((g) => paths.get(g.id)!.join(SEP) === key);
    if (exact.length === 1) return exact[0].id;
  }
  if (!leaf) return null;
  for (const variant of variants) {
    const last = variant[variant.length - 1];
    const byName = groups.filter((g) => g.name.trim().toLowerCase() === last);
    if (byName.length === 1) return byName[0].id;
  }
  return null;
}

/** The deepest suite every test is in or below that has a group. */
function groupOfSuites(
  groups: readonly GroupNode[],
  suites: ReadonlyMap<string, SuiteNode>,
  suiteIds: string[],
): string | null {
  const [first, ...rest] = suiteIds.map((id) => wayUp(suites, id));
  const shared = first.filter((id) => rest.every((way) => way.includes(id)));
  for (const suiteId of shared) {
    const group = groups.find((g) => g.suiteId === suiteId);
    if (group) return group.id;
  }
  return null;
}

/** The value most tests agree on. */
function mostOf(values: { key: string; n: number }[], total: number) {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v.key, (counts.get(v.key) ?? 0) + v.n);
  const [top] = [...counts].sort((a, b) => b[1] - a[1]);
  return top && top[1] / total >= MOST ? top[0] : null;
}

/** The group of a run, or null when its tests share none. Setup steps are not tests: leave them out of `tests`. */
export function groupOfRun(
  groups: readonly GroupNode[],
  suites: readonly SuiteNode[],
  tests: readonly RunTests[],
): string | null {
  if (!groups.length || !tests.length) return null;
  const byId = new Map(suites.map((s) => [s.id, s]));
  const total = tests.reduce((sum, t) => sum + t.n, 0);
  const inSuites = tests.filter((t) => t.suiteId && byId.has(t.suiteId));
  const known =
    inSuites.reduce((sum, t) => sum + t.n, 0) / total >= MOST &&
    inSuites.length > 0;
  if (known) {
    const found = groupOfSuites(groups, byId, [
      ...new Set(inSuites.map((t) => t.suiteId!)),
    ]);
    if (found) return found;
  }

  // by name: groups of suites that are known not to fit must not be guessed again
  const named = known ? groups.filter((g) => !g.suiteId) : groups;
  if (!named.length) return null;
  const suitePaths = namePaths(suites);
  const places = tests.flatMap((t) => {
    const path =
      (t.suiteId ? suitePaths.get(t.suiteId) : undefined) ??
      splitPath(t.suiteName ?? '');
    return path.length ? [{ path, n: t.n }] : [];
  });
  const placed = places.reduce((sum, p) => sum + p.n, 0);
  if (!placed) return null;
  const top = mostOf(
    places.map((p) => ({ key: p.path.join(SEP), n: p.n })),
    placed,
  );
  const exact = top && groupAtPath(named, top.split(SEP));
  if (exact) return exact;
  // several suites of one folder
  const root = mostOf(
    places.map((p) => ({ key: p.path[0], n: p.n })),
    placed,
  );
  return root ? groupAtPath(named, [root], false) : null;
}

/**
 * The groups to add for the chosen suites. Each goes into the group of the nearest folder above that has one, so
 * folders that are not chosen are skipped; a group made by hand with that name in that place is taken over.
 */
export function planGroups(
  suites: readonly SuiteNode[],
  chosen: ReadonlySet<string>,
  groups: readonly GroupNode[],
) {
  const byId = new Map(suites.map((s) => [s.id, s]));
  const below = new Map<string | null, SuiteNode[]>();
  for (const s of suites) {
    const parent = s.parentId && byId.has(s.parentId) ? s.parentId : null;
    below.set(parent, [...(below.get(parent) ?? []), s]);
  }
  /** Suite → its group: an existing one, or the suite's own id for one to be made. */
  const groupOf = new Map<string, { existing?: string; suiteId: string }>();
  for (const g of groups)
    if (g.suiteId)
      groupOf.set(g.suiteId, { existing: g.id, suiteId: g.suiteId });

  const create: { suiteId: string; name: string; parent: Place }[] = [];
  const adopt: { groupId: string; suiteId: string }[] = [];
  const taken = new Set<string>();
  let existing = 0;

  const visit = (suite: SuiteNode, parent: Place) => {
    let own = groupOf.get(suite.id);
    if (chosen.has(suite.id)) {
      if (own) existing++;
      else {
        const byHand =
          parent && !parent.existing
            ? undefined
            : groups.find(
                (g) =>
                  !g.suiteId &&
                  !taken.has(g.id) &&
                  g.parentId === (parent?.existing ?? null) &&
                  g.name.trim().toLowerCase() ===
                    suite.name.trim().toLowerCase(),
              );
        own = { existing: byHand?.id, suiteId: suite.id };
        if (byHand) {
          taken.add(byHand.id);
          adopt.push({ groupId: byHand.id, suiteId: suite.id });
          existing++;
        } else create.push({ suiteId: suite.id, name: suite.name, parent });
      }
    }
    for (const child of below.get(suite.id) ?? []) visit(child, own ?? parent);
  };
  for (const top of below.get(null) ?? []) visit(top, null);
  return { create, adopt, existing };
}
/** Where a new group goes: an existing group, the new group of a suite, or the top. */
type Place = { existing?: string; suiteId: string } | null;
