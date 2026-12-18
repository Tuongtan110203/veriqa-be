import { Injectable } from '@nestjs/common';
import { CiConnectionsService } from '../../executions/services/ci-connections.service';
import {
  GithubRepoClient,
  GithubRepoError,
  type PullFile,
  type RepoRef,
} from '../../automation/github-repo-client';
import { CaseCoverageService } from '../../executions/services/case-coverage.service';
import type { Membership } from '../../workspaces/roles';
import {
  analyze,
  areaOf,
  COVERAGE_REASON,
  type Impacted,
  kindOf,
  withCoverage,
} from '../impact';
import { PrChangeAnalysisService } from './pr-change-analysis.service';
import { PrErrors } from '../pr-impact.errors';
import { PrImpactRepository } from '../repositories/pr-impact.repository';

type Access = RepoRef & { defaultBranch: string };
const MAX_PULLS_REFRESHED = 10;

/** Pull requests of the connected repository, and what each may break. */
@Injectable()
export class PrImpactService {
  constructor(
    private readonly repo: PrImpactRepository,
    private readonly connections: CiConnectionsService,
    private readonly github: GithubRepoClient,
    private readonly changes: PrChangeAnalysisService,
    private readonly coverage: CaseCoverageService,
  ) {}

  async access(projectId: string): Promise<Access> {
    const access = await this.connections.repoAccess(projectId, 'source');
    if (!access) throw PrErrors.repoNotConnected();
    return access;
  }

  async onGithub<T>(work: () => Promise<T>) {
    try {
      return await work();
    } catch (e) {
      if (e instanceof GithubRepoError) throw PrErrors.githubFailed(e.message);
      throw e;
    }
  }

  /** Open pull requests from GitHub; ones that left the list are looked up to see if they were merged. */
  async sync(projectId: string) {
    const access = await this.access(projectId);
    const slug = `${access.owner}/${access.repo}`;
    const open = await this.onGithub(() => this.github.listOpenPulls(access));
    for (const pr of open)
      await this.repo.upsertPull({
        projectId,
        repo: slug,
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
    const gone = (await this.repo.openNumbers(projectId, slug))
      .filter((r) => !listed.has(r.number))
      .slice(0, MAX_PULLS_REFRESHED);
    for (const r of gone) {
      const pr = await this.onGithub(() =>
        this.github.getPull(access, r.number),
      );
      await this.repo.updatePull(r.id, { state: pr.state });
    }
    return this.list(projectId, true);
  }

  async list(projectId: string, openOnly: boolean) {
    const access = await this.connections.repoAccess(projectId, 'source');
    if (!access) return { connected: false as const, items: [] };
    const items = await this.repo.list(
      projectId,
      `${access.owner}/${access.repo}`,
      openOnly,
    );
    return {
      connected: true as const,
      repo: `${access.owner}/${access.repo}`,
      items: items.map((r) => ({
        id: r.id,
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
    const access = await this.access(projectId);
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

    const [cases, scripts, durations] = await Promise.all([
      this.repo.cases(projectId),
      this.repo.scripts(projectId),
      this.repo.durations(projectId),
    ]);
    const live = cases.filter((c) => !c.quarantined);
    const measured = await this.coverage.casesRunning(
      projectId,
      files.filter((f) => kindOf(f.path) === 'source').map((f) => f.path),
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
    const outcome = await this.changes.run(m, projectId, pr, files, live);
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

    const likely = result.impacted;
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
