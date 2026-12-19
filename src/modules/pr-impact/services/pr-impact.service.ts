import { Injectable } from '@nestjs/common';
import {
  GithubRepoClient,
  GithubRepoError,
  type PullFile,
} from '../../automation/github-repo-client';
import { CaseCoverageService } from '../../executions/services/case-coverage.service';
import type { Membership } from '../../workspaces/roles';
import {
  analyze,
  areaOf,
  COVERAGE_REASON,
  type Impacted,
  kindOf,
  levelOf,
  withCoverage,
} from '../impact';
import { graphImpact, type ServiceImpact } from '../service-graph';
import { PrChangeAnalysisService } from './pr-change-analysis.service';
import { PrErrors } from '../pr-impact.errors';
import { PrImpactRepository } from '../repositories/pr-impact.repository';
import {
  ProjectServicesService,
  type RepoAccess,
} from './project-services.service';

const MAX_PULLS_REFRESHED = 10;

/** Pull requests of the project's repositories (one per service, or the tests repository), and what each may break. */
@Injectable()
export class PrImpactService {
  constructor(
    private readonly repo: PrImpactRepository,
    private readonly services: ProjectServicesService,
    private readonly github: GithubRepoClient,
    private readonly changes: PrChangeAnalysisService,
    private readonly coverage: CaseCoverageService,
  ) {}

  /** Every repository read for pull requests; refused when there is none. */
  async repos(projectId: string): Promise<RepoAccess[]> {
    const all = await this.services.repos(projectId);
    if (!all.length) throw PrErrors.repoNotConnected();
    return all;
  }

  /** The repository this pull request comes from. */
  access(projectId: string, pr: { repo: string }): Promise<RepoAccess> {
    return this.services.repoFor(projectId, pr.repo);
  }

  async onGithub<T>(work: () => Promise<T>) {
    try {
      return await work();
    } catch (e) {
      if (e instanceof GithubRepoError) throw PrErrors.githubFailed(e.message);
      throw e;
    }
  }

  /**
   * Open pull requests of every repository; ones that left the list are looked up to see if they were merged.
   * A repository GitHub refuses is reported and the others still sync; refused everywhere = an error.
   */
  async sync(projectId: string) {
    const repos = await this.repos(projectId);
    const failed: { repo: string; message: string }[] = [];
    for (const access of repos)
      try {
        await this.syncRepo(projectId, access);
      } catch (e) {
        if (!(e instanceof GithubRepoError)) throw e;
        failed.push({ repo: access.slug, message: e.message });
      }
    if (failed.length === repos.length)
      throw PrErrors.githubFailed(
        failed.map((f) => `${f.repo}: ${f.message}`).join('; '),
      );
    return { ...(await this.list(projectId, true)), failed };
  }

  private async syncRepo(projectId: string, access: RepoAccess) {
    const open = await this.github.listOpenPulls(access);
    for (const pr of open)
      await this.repo.upsertPull({
        projectId,
        repo: access.slug,
        number: pr.number,
        title: pr.title ?? `#${pr.number}`,
        branch: pr.branch ?? '',
        baseBranch: pr.base ?? access.defaultBranch,
        headSha: pr.headSha,
        authorLogin: pr.author,
        url: pr.url,
        state: 'open',
      });
    const listed = new Set(open.map((o) => o.number));
    const gone = (await this.repo.openNumbers(projectId, access.slug))
      .filter((r) => !listed.has(r.number))
      .slice(0, MAX_PULLS_REFRESHED);
    for (const r of gone) {
      const pr = await this.github.getPull(access, r.number);
      await this.repo.updatePull(r.id, { state: pr.state });
    }
  }

  async list(projectId: string, openOnly: boolean) {
    const repos = await this.services.slugs(projectId);
    if (!repos.length) return { connected: false as const, items: [] };
    const items = await this.repo.list(projectId, repos, openOnly);
    return {
      connected: true as const,
      repos,
      items: items.map((r) => ({
        id: r.id,
        repo: r.repo,
        number: r.number,
        title: r.title,
        branch: r.branch,
        baseBranch: r.baseBranch,
        author: r.authorLogin,
        url: r.url,
        state: r.state,
        additions: r.additions,
        deletions: r.deletions,
        openedByVeriqa: r.openedByVeriqa,
        updatedAt: r.updatedAt,
        analysis: r.analysis && {
          riskScore: r.analysis.riskScore,
          riskLevel: r.analysis.riskLevel,
          selectedTests: r.analysis.selectedTests,
          totalTests: r.analysis.totalTests,
          services: (r.analysis.services as ServiceImpact[])
            .filter((x) => x.role === 'changed')
            .map((x) => x.name),
          outdated: r.analysis.headSha !== r.headSha,
        },
      })),
    };
  }

  async get(projectId: string, id: string) {
    const pr = await this.require(projectId, id);
    const analysis = await this.repo.latestAnalysis(id);
    const [files, impacted, proposed] = analysis
      ? await Promise.all([
          this.repo.files(analysis.id),
          this.repo.impacted(analysis.id),
          this.repo.proposed(analysis.id),
        ])
      : [[], [], []];
    return {
      id: pr.id,
      repo: pr.repo,
      number: pr.number,
      title: pr.title,
      branch: pr.branch,
      baseBranch: pr.baseBranch,
      author: pr.authorLogin,
      url: pr.url,
      state: pr.state,
      additions: pr.additions,
      deletions: pr.deletions,
      analysis: analysis && {
        riskScore: analysis.riskScore,
        riskLevel: analysis.riskLevel,
        factors: analysis.factors as { label: string; weight: number }[],
        areas: analysis.areas as { id: string; label: string; tests: number }[],
        selectedTests: analysis.selectedTests,
        totalTests: analysis.totalTests,
        smartDurationMs: analysis.smartDurationMs,
        fullDurationMs: analysis.fullDurationMs,
        summary: analysis.summary,
        // 'done': the AI read the change. Otherwise the tests are a rough match by words
        aiStatus: analysis.aiStatus as 'done' | 'skipped' | 'failed' | null,
        aiNote: analysis.aiNote,
        changes: analysis.changes as {
          id: string;
          title: string;
          kind: string;
          description: string;
          files: string[];
          covered: { code: string; reason: string }[];
        }[],
        proposed: proposed.map((p) => ({
          id: p.id,
          changeId: p.changeId,
          changeTitle: p.changeTitle,
          title: p.title,
          preconditions: p.preconditions,
          steps: p.steps as { action: string; expected: string }[],
          priority: p.priority,
          type: p.type,
          status: p.status,
          testCaseId: p.testCaseId,
        })),
        /** services changed by the pull request, and the ones that depend on them */
        services: analysis.services as ServiceImpact[],
        commentPosted: analysis.botCommentId !== null,
        outdated: analysis.headSha !== pr.headSha,
        analyzedAt: analysis.createdAt,
        files: files.map((f) => ({ ...f, kind: kindOf(f.path) })),
        tests: impacted,
      },
    };
  }

  /** Reads the changed files from GitHub and works out the impact. Replaces the analysis of this commit. */
  async analyze(m: Membership, projectId: string, id: string) {
    const pr = await this.require(projectId, id);
    const access = await this.access(projectId, pr);
    const fresh = await this.onGithub(() =>
      this.github.getPull(access, pr.number),
    );
    const files = await this.onGithub(() =>
      this.github.pullFiles(access, pr.number),
    );
    await this.repo.updatePull(id, {
      title: fresh.title ?? pr.title,
      headSha: fresh.headSha,
      state: fresh.state,
      additions: fresh.additions ?? files.reduce((n, f) => n + f.additions, 0),
      deletions: fresh.deletions ?? files.reduce((n, f) => n + f.deletions, 0),
    });

    const [cases, scripts, durations, graph] = await Promise.all([
      this.repo.cases(projectId),
      this.repo.scripts(projectId),
      this.repo.durations(projectId),
      this.services.nodes(projectId),
    ]);
    const live = cases.filter((c) => !c.quarantined);
    const repoKey = pr.repo.toLowerCase();
    // coverage may name the repository, or one of the services in it
    const measured = await this.coverage.casesRunning(
      projectId,
      files.filter((f) => kindOf(f.path) === 'source').map((f) => f.path),
      [
        repoKey,
        ...graph.services.filter((s) => s.repo === repoKey).map((s) => s.name),
      ],
    );
    const paths = files.map((f) => f.path);
    const serviceView = graphImpact(
      pr.repo,
      paths,
      graph.services,
      graph.edges,
      live,
      new Set(),
    );
    const rough = analyze(
      files.map((f: PullFile) => ({
        path: f.path,
        additions: f.additions,
        deletions: f.deletions,
        status: f.status,
        patch: f.patch,
      })),
      live,
      scripts,
      measured,
    );

    // the AI says what changed, which tests check it and which tests are missing
    const outcome = await this.changes.run(
      m,
      projectId,
      pr,
      files,
      live,
      serviceView.context,
    );
    let result = rough;
    if (outcome.status === 'done') {
      const byCode = new Map(live.map((c) => [c.code, c]));
      const merged = new Map<string, Impacted>();
      for (const ch of outcome.set.changes)
        for (const cv of ch.covered) {
          const c = byCode.get(cv.code);
          if (!c || merged.has(c.id)) continue;
          merged.set(c.id, {
            caseId: c.id,
            area: areaOf(ch.files[0] ?? ''),
            kind: 'direct',
            reason: `AI: ${ch.title} — ${cv.reason}`,
          });
        }
      // measured coverage, or a test whose own script or code appears in the change, needs no AI
      for (const i of rough.impacted)
        if (
          !merged.has(i.caseId) &&
          (i.reason.startsWith(COVERAGE_REASON) ||
            /^its script|mentions [A-Za-z]+-\d+$/.test(i.reason))
        )
          merged.set(i.caseId, i);
      const covered = withCoverage(rough, outcome.set.changes, measured);
      const impacted = [...merged.values()];
      result = {
        ...covered,
        impacted,
        // the counts by area follow the tests the AI named, not the rough match
        areas: covered.areas.map((x) => ({
          ...x,
          tests: impacted.filter((i) => i.area === x.id).length,
        })),
      };
    }

    // the graph adds the tests of the changed services and of the services that depend on them
    const fromGraph = graphImpact(
      pr.repo,
      paths,
      graph.services,
      graph.edges,
      live,
      new Set(result.impacted.map((i) => i.caseId)),
    );
    if (fromGraph.services.length) {
      const factors = [
        ...result.factors.filter((f) => f.weight > 0),
        ...fromGraph.factors,
      ];
      const score = Math.min(
        100,
        factors.reduce((n, f) => n + f.weight, 0),
      );
      result = {
        ...result,
        impacted: [...result.impacted, ...fromGraph.impacted],
        factors: factors.length ? factors : result.factors,
        score,
        level: levelOf(score),
      };
    }

    // a smart run is the tests that are likely affected; the others are worth a look
    const likely = result.impacted.filter((i) => i.kind === 'direct');
    const ms = (ids: string[]) =>
      ids.reduce((n, cid) => n + (durations.get(cid) ?? 0), 0) || null;
    await this.repo.saveAnalysis(
      {
        pullRequestId: id,
        headSha: fresh.headSha,
        riskScore: result.score,
        riskLevel: result.level,
        factors: result.factors,
        areas: result.areas,
        selectedTests: likely.length,
        totalTests: cases.length,
        smartDurationMs: ms(likely.map((i) => i.caseId)),
        fullDurationMs: ms(cases.map((c) => c.id)),
        analyzedBy: m.userId,
        summary: outcome.status === 'done' ? outcome.set.summary : null,
        changes: outcome.status === 'done' ? outcome.set.changes : [],
        aiStatus: outcome.status,
        aiNote: outcome.status === 'done' ? null : outcome.note,
        services: fromGraph.services,
      },
      result.files,
      result.impacted.map(({ caseId, ...rest }) => ({
        ...rest,
        testCaseId: caseId,
      })),
      outcome.status === 'done'
        ? outcome.set.missing.map((t) => ({
            changeId: t.changeId,
            changeTitle:
              outcome.set.changes.find((c) => c.id === t.changeId)?.title ?? '',
            title: t.title,
            preconditions: t.preconditions,
            steps: t.steps,
            priority: t.priority,
            type: t.type,
          }))
        : [],
    );
    return this.get(projectId, id);
  }

  async require(projectId: string, id: string) {
    const pr = await this.repo.find(projectId, id);
    if (!pr) throw PrErrors.notFound();
    return pr;
  }
}
