import { Injectable } from '@nestjs/common';
import {
  GithubRepoClient,
  GithubRepoError,
  type RepoRef,
} from '../../automation/github-repo-client';
import { CiConnectionsService } from '../../executions/services/ci-connections.service';
import { TokenService } from '../../security/token.service';
import type { Membership } from '../../workspaces/roles';
import type {
  CreateDependencyDto,
  CreateProjectServiceDto,
  UpdateProjectServiceDto,
} from '../dto/project-service.dto';
import { PrErrors } from '../pr-impact.errors';
import { ProjectServicesRepository } from '../repositories/project-services.repository';
import { CONTRACT_PRESETS } from '../change-sets';
import type { Edge, ServiceNode } from '../service-graph';

/** A repository PR Impact reads, with a token that can read it. */
export type RepoAccess = RepoRef & {
  defaultBranch: string;
  /** owner/name as GitHub writes it */
  slug: string;
};

const MAX_SUGGESTION_READS = 40;

const pgCode = (e: unknown) => {
  const err = e as {
    code?: string;
    constraint?: string;
    cause?: { code?: string; constraint?: string };
  };
  return {
    code: err?.code ?? err?.cause?.code,
    constraint: err?.constraint ?? err?.cause?.constraint ?? '',
  };
};

/**
 * The services of a project's application, the repositories (or monorepo folders) they live in, and the
 * dependencies the team declared between them.
 */
@Injectable()
export class ProjectServicesService {
  constructor(
    private readonly repo: ProjectServicesRepository,
    private readonly connections: CiConnectionsService,
    private readonly github: GithubRepoClient,
    private readonly tokens: TokenService,
  ) {}

  /** The services and the dependency graph, and the tests repository read when no service is listed. */
  async graph(projectId: string) {
    const [services, dependencies, tests] = await Promise.all([
      this.repo.list(projectId),
      this.repo.dependencies(projectId),
      this.connections.repoAccess(projectId).catch(() => null),
    ]);
    return {
      services,
      dependencies,
      testsRepo: tests ? `${tests.owner}/${tests.repo}` : null,
      /** starting points for contract paths, by kind of project */
      contractPresets: CONTRACT_PRESETS,
    };
  }

  async create(m: Membership, projectId: string, dto: CreateProjectServiceDto) {
    const own = dto.token?.trim() || undefined;
    const branch = dto.defaultBranch ?? 'main';
    await this.check(projectId, dto.repoOwner, dto.repoName, branch, own);
    const id = await this.unique(() =>
      this.repo.insert({
        projectId,
        name: dto.name,
        description: dto.description ?? '',
        repoOwner: dto.repoOwner,
        repoName: dto.repoName,
        defaultBranch: branch,
        pathPrefix: dto.pathPrefix ?? '',
        contractPaths: dto.contractPaths ?? [],
        tokenEncrypted: own ? this.tokens.encrypt(own) : null,
        tokenLast4: own ? own.slice(-4) : null,
        createdBy: m.userId,
      }),
    );
    return this.view(projectId, id);
  }

  async update(projectId: string, id: string, dto: UpdateProjectServiceDto) {
    const row = await this.require(projectId, id);
    const own = dto.token?.trim() || undefined;
    if (own || (dto.defaultBranch && dto.defaultBranch !== row.defaultBranch))
      await this.check(
        projectId,
        row.repoOwner,
        row.repoName,
        dto.defaultBranch ?? row.defaultBranch,
        own ??
          (row.tokenEncrypted
            ? this.tokens.decrypt(row.tokenEncrypted)
            : undefined),
      );
    await this.unique(() =>
      this.repo.update(id, {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.description !== undefined && {
          description: dto.description,
        }),
        ...(dto.defaultBranch !== undefined && {
          defaultBranch: dto.defaultBranch,
        }),
        ...(dto.pathPrefix !== undefined && { pathPrefix: dto.pathPrefix }),
        ...(dto.contractPaths !== undefined && {
          contractPaths: dto.contractPaths,
        }),
        ...(own && {
          tokenEncrypted: this.tokens.encrypt(own),
          tokenLast4: own.slice(-4),
        }),
      }),
    );
    return this.view(projectId, id);
  }

  /** Its dependencies go with it; pull requests already read stay. */
  async remove(projectId: string, id: string) {
    if (!(await this.repo.delete(projectId, id)))
      throw PrErrors.serviceNotFound();
  }

  async addDependency(
    m: Membership,
    projectId: string,
    dto: CreateDependencyDto,
  ) {
    if (dto.fromServiceId === dto.toServiceId) throw PrErrors.dependencySelf();
    await this.require(projectId, dto.fromServiceId);
    await this.require(projectId, dto.toServiceId);
    const id = await this.unique(() =>
      this.repo.insertDependency({
        projectId,
        fromServiceId: dto.fromServiceId,
        toServiceId: dto.toServiceId,
        kind: dto.kind ?? 'calls',
        note: dto.note ?? '',
        createdBy: m.userId,
      }),
    );
    const all = await this.repo.dependencies(projectId);
    return all.find((d) => d.id === id)!;
  }

  async removeDependency(projectId: string, id: string) {
    if (!(await this.repo.deleteDependency(projectId, id)))
      throw PrErrors.dependencyNotFound();
  }

  /**
   * Dependencies the code itself shows: a service whose package.json lists the package another service
   * publishes. Already declared ones are left out. Repositories that cannot be read are named.
   */
  async suggestions(projectId: string) {
    const rows = await this.repo.listSecret(projectId);
    const declared = new Set(
      (await this.repo.dependencies(projectId)).map(
        (d) => `${d.fromServiceId}>${d.toServiceId}`,
      ),
    );
    const manifests = new Map<
      string,
      { name: string | null; uses: Set<string> }
    >();
    const unreadable: string[] = [];
    for (const row of rows.slice(0, MAX_SUGGESTION_READS)) {
      try {
        const token = await this.tokenOf(projectId, row);
        const text = await this.github.readFile(
          { owner: row.repoOwner, repo: row.repoName, token },
          `${row.pathPrefix}package.json`,
          row.defaultBranch,
        );
        manifests.set(row.id, readManifest(text));
      } catch {
        unreadable.push(row.name);
      }
    }
    const byPackage = new Map<string, string>();
    for (const [id, m] of manifests) if (m.name) byPackage.set(m.name, id);
    const names = new Map(rows.map((r) => [r.id, r.name]));
    const items: {
      fromServiceId: string;
      toServiceId: string;
      kind: 'library';
      reason: string;
    }[] = [];
    for (const [from, m] of manifests)
      for (const pkg of m.uses) {
        const to = byPackage.get(pkg);
        if (!to || to === from || declared.has(`${from}>${to}`)) continue;
        items.push({
          fromServiceId: from,
          toServiceId: to,
          kind: 'library',
          reason: `${names.get(from)}'s package.json uses ${pkg} (${names.get(to)})`,
        });
      }
    return { items, unreadable };
  }

  // ── for PR Impact ──

  /**
   * Every repository PR Impact reads: those of the services, or the tests repository when the project lists
   * none. Empty when nothing is connected.
   */
  async repos(projectId: string): Promise<RepoAccess[]> {
    const rows = await this.repo.listSecret(projectId);
    if (!rows.length) {
      const tests = await this.connections.repoAccess(projectId);
      return tests ? [{ ...tests, slug: `${tests.owner}/${tests.repo}` }] : [];
    }
    // a repository shared by several services (monorepo) is read once, with a token of its own if one has it
    const sorted = [...rows].sort(
      (a, b) => Number(!!b.tokenEncrypted) - Number(!!a.tokenEncrypted),
    );
    const out = new Map<string, RepoAccess>();
    for (const row of sorted) {
      const key = `${row.repoOwner}/${row.repoName}`.toLowerCase();
      if (out.has(key)) continue;
      out.set(key, {
        owner: row.repoOwner,
        repo: row.repoName,
        defaultBranch: row.defaultBranch,
        token: await this.tokenOf(projectId, row),
        slug: `${row.repoOwner}/${row.repoName}`,
      });
    }
    return [...out.values()];
  }

  /** The repositories read for pull requests, as owner/name, without touching any token. */
  async slugs(projectId: string): Promise<string[]> {
    const rows = await this.repo.list(projectId);
    if (!rows.length) {
      const tests = await this.connections.get(projectId);
      return tests ? [`${tests.repoOwner}/${tests.repoName}`] : [];
    }
    const out = new Map<string, string>();
    for (const r of rows) {
      const slug = `${r.repoOwner}/${r.repoName}`;
      if (!out.has(slug.toLowerCase())) out.set(slug.toLowerCase(), slug);
    }
    return [...out.values()];
  }

  /** The repository the tests live in (the CI connection's), as owner/name; null when none is connected. */
  async testsRepo(projectId: string): Promise<string | null> {
    const tests = await this.connections.get(projectId);
    return tests ? `${tests.repoOwner}/${tests.repoName}` : null;
  }

  /** The repository a pull request was read from. */
  async repoFor(projectId: string, slug: string) {
    const all = await this.repos(projectId);
    const found = all.find((r) => r.slug.toLowerCase() === slug.toLowerCase());
    if (!found) throw PrErrors.repoNotConnected();
    return found;
  }

  /** The graph as the analysis reads it. */
  async nodes(projectId: string): Promise<{
    services: ServiceNode[];
    edges: Edge[];
  }> {
    const [rows, deps] = await Promise.all([
      this.repo.list(projectId),
      this.repo.dependencies(projectId),
    ]);
    return {
      services: rows.map((r) => ({
        id: r.id,
        name: r.name,
        repo: `${r.repoOwner}/${r.repoName}`.toLowerCase(),
        pathPrefix: r.pathPrefix,
        contractPaths: r.contractPaths,
      })),
      edges: deps.map((d) => ({
        from: d.fromServiceId,
        to: d.toServiceId,
        kind: d.kind,
      })),
    };
  }

  // ── helpers ──

  private async view(projectId: string, id: string) {
    const all = await this.repo.list(projectId);
    return all.find((s) => s.id === id)!;
  }

  private async require(projectId: string, id: string) {
    const row = await this.repo.find(projectId, id);
    if (!row) throw PrErrors.serviceNotFound();
    return row;
  }

  private async tokenOf(
    projectId: string,
    row: { tokenEncrypted: string | null },
  ) {
    if (row.tokenEncrypted) return this.tokens.decrypt(row.tokenEncrypted);
    const token = await this.connections.tokenFor(projectId);
    if (!token) throw PrErrors.serviceTokenRequired();
    return token;
  }

  /** The token must reach the branch, or PR Impact could not read the repository later. */
  private async check(
    projectId: string,
    owner: string,
    repo: string,
    branch: string,
    own?: string,
  ) {
    const token = own ?? (await this.connections.tokenFor(projectId));
    if (!token) throw PrErrors.serviceTokenRequired();
    try {
      await this.github.branchSha({ owner, repo, token }, branch);
    } catch (e) {
      if (e instanceof GithubRepoError) throw PrErrors.githubFailed(e.message);
      throw e;
    }
  }

  private async unique<T>(work: () => Promise<T>) {
    try {
      return await work();
    } catch (e) {
      const { code, constraint } = pgCode(e);
      if (code !== '23505') throw e;
      if (constraint.includes('name')) throw PrErrors.serviceNameTaken();
      if (constraint.includes('place')) throw PrErrors.servicePlaceTaken();
      throw PrErrors.dependencyExists();
    }
  }
}

/** The package a package.json publishes, and the packages it uses. Anything unreadable is nothing. */
export function readManifest(text: string | null): {
  name: string | null;
  uses: Set<string>;
} {
  if (!text) return { name: null, uses: new Set() };
  try {
    const json = JSON.parse(text) as Record<string, unknown>;
    const uses = new Set<string>();
    for (const key of [
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'optionalDependencies',
    ]) {
      const deps = json[key];
      if (deps && typeof deps === 'object')
        for (const name of Object.keys(deps)) uses.add(name);
    }
    return {
      name: typeof json.name === 'string' ? json.name : null,
      uses,
    };
  } catch {
    return { name: null, uses: new Set() };
  }
}
