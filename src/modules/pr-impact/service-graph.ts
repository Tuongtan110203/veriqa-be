/**
 * Services of a project (microservices, or folders of a monorepo) and the dependencies people declared between
 * them. Pure functions, no I/O: which services a pull request changes, which services depend on those, and
 * which tests belong to each service.
 */
import { matchesContract } from './change-sets';
import type { CaseInfo, Impacted } from './impact';

export type ServiceNode = {
  id: string;
  name: string;
  /** owner/name, lower case */
  repo: string;
  /** '' = the whole repository, else a folder ending in '/' */
  pathPrefix: string;
  /** globs, relative to the folder, of what other repositories rely on */
  contractPaths?: string[];
};

export const DEPENDENCY_KINDS = [
  'calls',
  'library',
  'contract',
  'event',
] as const;
export type DependencyKind = (typeof DEPENDENCY_KINDS)[number];

/** `from` depends on `to`: a change to `to` can break `from`. */
export type Edge = { from: string; to: string; kind: DependencyKind };

export type ServiceImpact = {
  id: string;
  name: string;
  role: 'changed' | 'dependent';
  /** 0 for a changed service, 1 for a direct dependent, … */
  depth: number;
  /** names from this service to the changed one: ['checkout', 'order', 'payment'] */
  via: string[];
  /** how this service depends on the next one in `via` */
  kind: DependencyKind | null;
  /** changed files in this service (changed services only) */
  files: number;
  /** tests linked to this service that the analysis added */
  tests: number;
  /** changed services: the contract files the pull request changes */
  contract?: string[];
  /** direct dependents of a changed contract that have no pull request alongside this one */
  missing?: boolean;
};

/** How deep a change is followed through the graph. */
export const MAX_DEPTH = 3;

/** Files that describe what one service promises to another: an API, a schema, an event. */
const CONTRACT =
  /(^|\/)(openapi|swagger|asyncapi)[^/]*\.(ya?ml|json)$|\.(proto|graphql|gql|avsc)$|(^|\/)(contracts?|schemas?|events?)\/[^/]+\.(json|ya?ml|ts)$/i;
export const isContractFile = (p: string) => CONTRACT.test(p);

/** The service a file of this repository belongs to: the one with the longest matching folder. */
export function serviceOfFile(
  repo: string,
  path: string,
  services: ServiceNode[],
): ServiceNode | null {
  let best: ServiceNode | null = null;
  for (const s of services) {
    if (s.repo !== repo.toLowerCase()) continue;
    if (s.pathPrefix && !path.startsWith(s.pathPrefix)) continue;
    if (!best || s.pathPrefix.length > best.pathPrefix.length) best = s;
  }
  return best;
}

/** The changed services of a pull request, with their changed files. */
export function changedServices(
  repo: string,
  paths: string[],
  services: ServiceNode[],
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const p of paths) {
    const s = serviceOfFile(repo, p, services);
    if (s) out.set(s.id, [...(out.get(s.id) ?? []), p]);
  }
  return out;
}

/**
 * Services that depend on the changed ones, directly or through others, nearest first. Each is reached by
 * its shortest path; a changed service is never listed as a dependent.
 */
export function dependents(
  changed: Iterable<string>,
  edges: Edge[],
  maxDepth = MAX_DEPTH,
): { id: string; depth: number; path: string[]; kind: DependencyKind }[] {
  const seen = new Set(changed);
  const out: {
    id: string;
    depth: number;
    path: string[];
    kind: DependencyKind;
  }[] = [];
  let frontier = [...seen].map((id) => ({ id, path: [id] }));
  for (let depth = 1; depth <= maxDepth && frontier.length; depth++) {
    const next: { id: string; path: string[] }[] = [];
    for (const f of frontier)
      for (const e of edges) {
        if (e.to !== f.id || seen.has(e.from)) continue;
        seen.add(e.from);
        const path = [e.from, ...f.path];
        out.push({ id: e.from, depth, path, kind: e.kind });
        next.push({ id: e.from, path });
      }
    frontier = next;
  }
  return out;
}

/** "@Repo:Payment", "repo:payment", "service:payment" and "payment" all name the service payment. */
const tagName = (tag: string) => tag.trim().replace(/^@/, '').toLowerCase();

/** The services a test case belongs to: tags `repo:<name>` or `service:<name>`, or a tag that is exactly the name. */
export function servicesOfCase(c: CaseInfo, names: Set<string>): string[] {
  const out = new Set<string>();
  for (const t of c.tags.map(tagName)) {
    const name = t.replace(/^(repo|service):/, '');
    if (names.has(name)) out.add(name);
  }
  return [...out];
}

export type GraphOutcome = {
  services: ServiceImpact[];
  impacted: Impacted[];
  factors: { label: string; weight: number }[];
  /** what the AI is told about the services */
  context: string | null;
};

/**
 * What the graph adds to an analysis. Tests of a changed service and of its dependents are "indirect"
 * (worth a look, not run by default), except when the change touches a contract file (OpenAPI, proto,
 * GraphQL, event schema): then the tests of the services that depend on it directly are "direct".
 */
export function graphImpact(
  repo: string,
  files: string[],
  services: ServiceNode[],
  edges: Edge[],
  cases: CaseInfo[],
  already: Set<string>,
  /** repositories (owner/name, lower case) that have a pull request in the same change set */
  alongside: Set<string> = new Set(),
): GraphOutcome {
  const byId = new Map(services.map((s) => [s.id, s]));
  const changed = changedServices(repo, files, services);
  if (!changed.size)
    return { services: [], impacted: [], factors: [], context: null };
  const deps = dependents(changed.keys(), edges);
  // a contract file by its name (OpenAPI, proto…) or by the paths the repository declares
  const contractOf = (p: string) => {
    const s = serviceOfFile(repo, p, services);
    return (
      isContractFile(p) ||
      (!!s && matchesContract(p, s.pathPrefix, s.contractPaths ?? []))
    );
  };
  const contractFiles = files.filter(contractOf);
  const names = new Set(services.map((s) => s.name));
  const casesOf = new Map<string, CaseInfo[]>();
  for (const c of cases)
    for (const n of servicesOfCase(c, names))
      casesOf.set(n, [...(casesOf.get(n) ?? []), c]);

  const impacted = new Map<string, Impacted>();
  const counts = new Map<string, number>();
  const note = (service: string, i: Impacted) => {
    if (already.has(i.caseId)) return;
    const seen = impacted.get(i.caseId);
    if (seen && !(seen.kind === 'indirect' && i.kind === 'direct')) return;
    if (!seen) counts.set(service, (counts.get(service) ?? 0) + 1);
    impacted.set(i.caseId, i);
  };

  for (const [id] of changed) {
    const s = byId.get(id)!;
    for (const c of casesOf.get(s.name) ?? [])
      note(s.name, {
        caseId: c.id,
        area: s.name,
        kind: 'indirect',
        reason: `belongs to service ${s.name}, which this pull request changes`,
      });
  }
  for (const d of deps) {
    const s = byId.get(d.id)!;
    const chain = d.path.map((x) => byId.get(x)!.name);
    // whatever the kind of link, a changed contract reaches the services that use this one directly
    const direct = d.depth === 1 && contractFiles.length > 0;
    for (const c of casesOf.get(s.name) ?? [])
      note(s.name, {
        caseId: c.id,
        area: s.name,
        kind: direct ? 'direct' : 'indirect',
        reason: direct
          ? `${s.name} depends on ${chain[1]}, whose contract ${contractFiles[0].split('/').pop()} this pull request changes`
          : `${chain.join(' → ')}: ${s.name} depends on ${chain[chain.length - 1]}, which this pull request changes`,
      });
  }

  const impacts: ServiceImpact[] = [
    ...[...changed].map(([id, list]) => ({
      id,
      name: byId.get(id)!.name,
      role: 'changed' as const,
      depth: 0,
      via: [byId.get(id)!.name],
      kind: null,
      files: list.length,
      tests: counts.get(byId.get(id)!.name) ?? 0,
      contract: list.filter(contractOf),
    })),
    ...deps.map((d) => ({
      id: d.id,
      name: byId.get(d.id)!.name,
      role: 'dependent' as const,
      depth: d.depth,
      via: d.path.map((x) => byId.get(x)!.name),
      kind: d.kind,
      files: 0,
      tests: counts.get(byId.get(d.id)!.name) ?? 0,
      missing:
        d.depth === 1 &&
        contractFiles.length > 0 &&
        byId.get(d.id)!.repo !== repo.toLowerCase() &&
        !alongside.has(byId.get(d.id)!.repo),
    })),
  ];

  const factors: GraphOutcome['factors'] = [];
  const changedNames = impacts
    .filter((i) => i.role === 'changed')
    .map((i) => i.name);
  const near = deps.filter((d) => d.depth === 1);
  if (deps.length)
    factors.push({
      label: `${changedNames.join(', ')} ${changedNames.length === 1 ? 'is' : 'are'} used by ${deps.length} other service${deps.length === 1 ? '' : 's'} (${deps
        .slice(0, 3)
        .map((d) => byId.get(d.id)!.name)
        .join(', ')}${deps.length > 3 ? ', …' : ''})`,
      weight: Math.min(15, near.length * 5 + (deps.length - near.length) * 2),
    });
  if (contractFiles.length && near.length)
    factors.push({
      label: `Contract changed (${contractFiles
        .slice(0, 2)
        .map((p) => p.split('/').pop())
        .join(', ')}) that other services rely on`,
      weight: 15,
    });
  const missing = impacts.filter((i) => i.missing);
  if (missing.length)
    factors.push({
      label: `${missing.map((i) => i.name).join(', ')} ${missing.length === 1 ? 'relies' : 'rely'} on the changed contract and ${missing.length === 1 ? 'has' : 'have'} no pull request alongside this one`,
      weight: Math.min(20, 10 * missing.length),
    });
  if (changed.size >= 3)
    factors.push({
      label: `Touches ${changed.size} services at once`,
      weight: 5,
    });

  const context = [
    `Services this pull request changes: ${impacts
      .filter((i) => i.role === 'changed')
      .map((i) => `${i.name} (${i.files} file${i.files === 1 ? '' : 's'})`)
      .join(', ')}.`,
    deps.length
      ? `Services that depend on them (declared by the team): ${deps
          .map(
            (d) =>
              `${byId.get(d.id)!.name} depends on ${byId.get(d.path[1])!.name}${d.depth > 1 ? `, which leads to ${byId.get(d.path[d.path.length - 1])!.name}` : ''}`,
          )
          .join('; ')}.`
      : 'No other service is declared to depend on them.',
    'If a change alters an API, message or data that a dependent service uses, say so in the change description, and treat tests of that dependent as covering it only when they really exercise that path.',
  ].join('\n');

  return {
    services: impacts,
    impacted: [...impacted.values()],
    factors,
    context,
  };
}
