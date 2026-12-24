import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  GithubRepoClient,
  GithubRepoError,
  type PullFile,
} from '../../automation/github-repo-client';
import { RealtimeService } from '../../realtime/realtime.service';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { CaseCoverageService } from '../../executions/services/case-coverage.service';
import type { Membership } from '../../workspaces/roles';
import {
  analyze,
  areaOf,
  COVERAGE_REASON,
  type Impacted,
  coverFiles,
  kindOf,
  riskOf,
  withCoverage,
} from '../impact';
import { graphImpact, type ServiceImpact } from '../service-graph';
import { PrChangeAnalysisService } from './pr-change-analysis.service';
import { PrErrors } from '../pr-impact.errors';
import { PrImpactRepository } from '../repositories/pr-impact.repository';
import { ChangeSetsService } from './change-sets.service';
import {
  ProjectServicesService,
  type RepoAccess,
} from './project-services.service';

const MAX_PULLS_REFRESHED = 10;
/** An analysis marked as running for longer than this was lost (the server stopped during it). */
const ANALYZING_STALE_MS = 15 * 60_000;

/** Whether an analysis of this pull request is running now. */
export const analyzing = (since: string | null) =>
  !!since && Date.now() - Date.parse(since) < ANALYZING_STALE_MS;

/** Pull requests of the project's repositories (one per service, or the tests repository), and what each may break. */
@Injectable()
export class PrImpactService {
  private readonly log = new Logger(PrImpactService.name);

  constructor(
    private readonly realtime: RealtimeService,
    private readonly repo: PrImpactRepository,
    private readonly services: ProjectServicesService,
    private readonly changeSets: ChangeSetsService,
    private readonly github: GithubRepoClient,
    private readonly changes: PrChangeAnalysisService,
    private readonly coverage: CaseCoverageService,
    private readonly notifications: NotificationsService,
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
    await this.changeSets.regroup(projectId);
    return { ...(await this.list(projectId, true)), failed };
  }

  /**
   * One pull request, as a webhook names it: read from GitHub and saved. Null when the repository is not one
   * the project reads.
   */
  async syncPull(projectId: string, repo: string, number: number) {
    const access = (await this.services.repos(projectId)).find(
      (r) => r.slug.toLowerCase() === repo.toLowerCase(),
    );
    if (!access) return null;
    const pr = await this.github.getPull(access, number);
    const id = await this.repo.upsertPull({
      projectId,
      repo: access.slug,
      number,
      title: pr.title ?? `#${number}`,
      branch: pr.branch ?? '',
      baseBranch: pr.base ?? access.defaultBranch,
      headSha: pr.headSha,
      authorLogin: pr.author,
      url: pr.url,
      state: pr.state,
      draft: pr.draft ?? false,
    });
    await this.changeSets.regroup(projectId);
    return { id, draft: pr.draft ?? false };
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
        draft: pr.draft ?? false,
      });
    const listed = new Set(open.map((o) => o.number));
    const gone = (await this.repo.openNumbers(projectId, access.slug))
      .filter((r) => !listed.has(r.number))
      .slice(0, MAX_PULLS_REFRESHED);
    for (const r of gone) {
      const pr = await this.github.getPull(access, r.number);
      await this.repo.updatePull(r.id, {
        state: pr.state,
        draft: pr.draft ?? false,
      });
    }
  }

  async list(projectId: string, openOnly: boolean) {
    const repos = await this.services.slugs(projectId);
    if (!repos.length) return { connected: false as const, items: [] };
    const [items, sizes] = await Promise.all([
      this.repo.list(projectId, repos, openOnly),
      this.changeSets.sizes(projectId),
    ]);
    const live = await this.repo.directCounts(
      items.flatMap((r) => (r.analysis ? [r.analysis.id] : [])),
    );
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
        /** not ready for review: the webhook does not analyze it until it is */
        draft: r.draft,
        /** an analysis is running (the webhook's, or one started from the page) */
        analyzing: analyzing(r.analyzingSince),
        additions: r.additions,
        deletions: r.deletions,
        openedByVeriqa: r.openedByVeriqa,
        updatedAt: r.updatedAt,
        /** pull requests of other repositories made together with this one */
        changeSet: r.changeSetId
          ? { id: r.changeSetId, size: sizes.get(r.changeSetId) ?? 1 }
          : null,
        analysis: r.analysis && {
          riskScore: r.analysis.riskScore,
          riskLevel: r.analysis.riskLevel,
          // counted now, as the detail shows them: test cases deleted since the analysis are gone
          selectedTests: live.get(r.analysis.id) ?? 0,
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
    const together = await this.changeSets.view(projectId, pr, analysis);
    // the tests a change names, as they are now: each with its id and title to open it, deleted ones left out
    const byCode = new Map(
      analysis
        ? (await this.repo.cases(projectId)).map((c) => [
            c.code.toUpperCase(),
            c,
          ])
        : [],
    );
    type Change = {
      id: string;
      title: string;
      kind: string;
      description: string;
      files: string[];
      covered: { code: string; reason: string }[];
    };
    const changes = ((analysis?.changes ?? []) as Change[]).map((c) => ({
      ...c,
      covered: c.covered.flatMap((x) => {
        const found = byCode.get(x.code.toUpperCase());
        return found
          ? [{ ...x, testCaseId: found.id, title: found.title }]
          : [];
      }),
    }));
    return {
      ...together,
      id: pr.id,
      repo: pr.repo,
      number: pr.number,
      title: pr.title,
      branch: pr.branch,
      baseBranch: pr.baseBranch,
      author: pr.authorLogin,
      url: pr.url,
      state: pr.state,
      draft: pr.draft,
      analyzing: analyzing(pr.analyzingSince),
      /** why the last analysis failed; null once one succeeds or a new one starts */
      analyzeError: pr.analyzeError,
      additions: pr.additions,
      deletions: pr.deletions,
      analysis: analysis && {
        riskScore: analysis.riskScore,
        riskLevel: analysis.riskLevel,
        factors: analysis.factors as { label: string; weight: number }[],
        areas: analysis.areas as { id: string; label: string; tests: number }[],
        selectedTests: impacted.filter((x) => x.kind === 'direct').length,
        totalTests: analysis.totalTests,
        smartDurationMs: analysis.smartDurationMs,
        fullDurationMs: analysis.fullDurationMs,
        summary: analysis.summary,
        // 'done': the AI read the change. Otherwise the tests are a rough match by words
        aiStatus: analysis.aiStatus as 'done' | 'skipped' | 'failed' | null,
        aiNote: analysis.aiNote,
        changes,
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

  /**
   * Starts an analysis and answers at once: the AI may take minutes, longer than a proxy waits for a reply.
   * The page follows it through `analyzing` and the realtime event; one already running is not started twice.
   */
  async analyzeInBackground(m: Membership, projectId: string, id: string) {
    const pr = await this.require(projectId, id);
    if (!analyzing(pr.analyzingSince)) {
      await this.repo.updatePull(id, {
        analyzingSince: new Date().toISOString(),
        analyzeError: null,
      });
      // it may take minutes: whoever asked is told when it ends, wherever they are in the app
      const label = `#${pr.number} ${pr.title}`;
      const href = `/pull-requests?project=${projectId}&pr=${id}`;
      void this.tracked(projectId, id, () => this.analyze(m, projectId, id))
        .then(() =>
          this.notifications.send({
            projectId,
            to: [m.userId],
            kind: 'ai',
            event: 'ai_finished',
            title: 'A pull request was analyzed',
            body: label,
            href,
          }),
        )
        .catch(async (e: unknown) => {
          this.log.warn(`Analysis of pull request ${id} failed: ${String(e)}`);
          await this.notifications.send({
            projectId,
            to: [m.userId],
            kind: 'ai',
            event: 'ai_finished',
            title: 'A pull request could not be analyzed',
            body: `${label} · ${e instanceof Error ? e.message : String(e)}`.slice(
              0,
              400,
            ),
            href,
          });
        });
    }
    return this.get(projectId, id);
  }

  /** Runs an analysis with the pull request marked as analyzing; a failure is kept for the page to show. */
  async tracked<T>(projectId: string, id: string, work: () => Promise<T>) {
    await this.repo.updatePull(id, {
      analyzingSince: new Date().toISOString(),
      analyzeError: null,
    });
    await this.realtime.emitForProject(projectId, 'pull_requests');
    try {
      const done = await work();
      await this.repo.updatePull(id, { analyzingSince: null });
      return done;
    } catch (e) {
      await this.repo.updatePull(id, {
        analyzingSince: null,
        analyzeError: (e instanceof Error ? e.message : String(e)).slice(
          0,
          500,
        ),
      });
      throw e;
    } finally {
      await this.realtime.emitForProject(projectId, 'pull_requests');
    }
  }

  /**
   * Reads the changed files from GitHub and works out the impact. Replaces the analysis of this commit.
   * `reuse` (automatic runs): a new commit whose diff is the same as the one the AI last read (a rebase, an
   * empty commit) moves that analysis to the new commit instead of asking the AI again.
   */
  async analyze(
    m: Membership,
    projectId: string,
    id: string,
    opts: { reuse?: boolean } = {},
  ) {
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
      draft: fresh.draft ?? false,
      additions: fresh.additions ?? files.reduce((n, f) => n + f.additions, 0),
      deletions: fresh.deletions ?? files.reduce((n, f) => n + f.deletions, 0),
    });

    const diffHash = fingerprint(files);
    if (opts.reuse) {
      const last = await this.repo.latestAnalysis(id);
      if (last && last.diffHash === diffHash && last.aiStatus === 'done') {
        if (last.headSha !== fresh.headSha)
          try {
            await this.repo.updateAnalysis(last.id, { headSha: fresh.headSha });
          } catch {
            // that commit has an analysis of its own already: it is the one shown
          }
        return this.get(projectId, id);
      }
    }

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
    const alongside = await this.changeSets.alongside(pr);
    const serviceView = graphImpact(
      pr.repo,
      paths,
      graph.services,
      graph.edges,
      live,
      new Set(),
      alongside,
    );
    const related = await this.relatedDiffs(projectId, pr);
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
      related,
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
      alongside,
    );
    const impacted = [...result.impacted, ...fromGraph.impacted];
    // a smart run is the tests that are likely affected; the others are worth a look
    const likely = impacted.filter((i) => i.kind === 'direct');
    const lastResult = new Map(live.map((c) => [c.id, c.lastResult]));
    // the risk speaks of the final list only, never of a rough match the AI dropped
    result = {
      ...result,
      impacted,
      ...riskOf(
        result.files,
        likely.map((i) => ({ lastResult: lastResult.get(i.caseId) ?? '' })),
        fromGraph.factors,
        { testsHere: await this.testsHere(projectId, pr.repo) },
      ),
    };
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
        changeSet: outcome.status === 'done' ? outcome.set.changeSet : null,
        diffHash,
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

  /**
   * A proposed test became a test case: it now checks its change, joins the tests to run, the files of that
   * change may have a test now, and the risk and counts follow. No AI call; the next analysis re-reads all.
   */
  async applyAccepted(
    projectId: string,
    prId: string,
    proposal: { analysisId: string; changeId: string; changeTitle: string },
    testCase: { id: string; code: string },
  ) {
    const pr = await this.require(projectId, prId);
    const analysis = await this.repo.latestAnalysis(prId);
    // a proposal of an older analysis: its change ids mean nothing in the newest one
    if (!analysis || analysis.id !== proposal.analysisId) return;
    type Change = {
      id: string;
      title: string;
      files: string[];
      covered: { code: string; reason: string }[];
    };
    const changes = (analysis.changes as Change[]).map((c) =>
      c.id === proposal.changeId &&
      !c.covered.some((x) => x.code === testCase.code)
        ? {
            ...c,
            covered: [
              ...c.covered,
              { code: testCase.code, reason: 'added from this pull request' },
            ],
          }
        : c,
    );
    const change = changes.find((c) => c.id === proposal.changeId);
    await this.repo.upsertImpacted({
      analysisId: analysis.id,
      testCaseId: testCase.id,
      area: areaOf(change?.files[0] ?? ''),
      kind: 'direct',
      reason: `added from this pull request for: ${change?.title ?? proposal.changeTitle}`,
    });
    const files = await this.repo.files(analysis.id);
    const now = coverFiles(files, changes);
    await this.repo.setCovered(
      analysis.id,
      now.filter((x, i) => x.covered && !files[i].covered).map((x) => x.path),
    );
    await this.repo.updateAnalysis(analysis.id, { changes });
    await this.rescore(projectId, pr, analysis.id, now);
  }

  /** Risk, counts and durations of an analysis from what it holds now. */
  private async rescore(
    projectId: string,
    pr: { id: string; repo: string; changeSetId: string | null },
    analysisId: string,
    files: {
      path: string;
      additions: number;
      deletions: number;
      covered: boolean;
    }[],
  ) {
    const [tests, cases, durations, graph] = await Promise.all([
      this.repo.impacted(analysisId),
      this.repo.cases(projectId),
      this.repo.durations(projectId),
      this.services.nodes(projectId),
    ]);
    const likely = tests.filter((x) => x.kind === 'direct');
    const live = cases.filter((c) => !c.quarantined);
    const extra = graphImpact(
      pr.repo,
      files.map((f) => f.path),
      graph.services,
      graph.edges,
      live,
      new Set(),
      await this.changeSets.alongside(pr),
    ).factors;
    const risk = riskOf(files, likely, extra, {
      testsHere: await this.testsHere(projectId, pr.repo),
    });
    const ms = (ids: string[]) =>
      ids.reduce((n, cid) => n + (durations.get(cid) ?? 0), 0) || null;
    await this.repo.updateAnalysis(analysisId, {
      riskScore: risk.score,
      riskLevel: risk.level,
      factors: risk.factors,
      selectedTests: likely.length,
      totalTests: cases.length,
      smartDurationMs: ms(likely.map((x) => x.testCaseId)),
      fullDurationMs: ms(cases.map((c) => c.id)),
    });
  }

  /**
   * The diffs of the other open pull requests of its change set, short, for the AI to compare with. A
   * repository that cannot be read is left out.
   */
  private async relatedDiffs(
    projectId: string,
    pr: { id: string; changeSetId: string | null },
  ) {
    if (!pr.changeSetId) return null;
    const others = (await this.changeSets.members(pr.changeSetId))
      .filter((m) => m.id !== pr.id && m.state !== 'closed')
      .slice(0, 3);
    const parts: string[] = [];
    let budget = 9_000;
    for (const o of others) {
      try {
        const access = await this.services.repoFor(projectId, o.repo);
        const files = await this.github.pullFiles(access, o.number);
        const diff = files
          .map(
            (f) => `--- ${f.path}\n${(f.patch ?? '(no diff)').slice(0, 2_000)}`,
          )
          .join('\n')
          .slice(0, Math.max(0, Math.min(4_000, budget)));
        budget -= diff.length;
        parts.push(
          `<pull_request repo="${o.repo}" number="${o.number}" state="${o.state}" title="${o.title.replace(/"/g, "'")}">\n${diff}\n</pull_request>`,
        );
      } catch {
        // not readable now: the analysis goes on without it
      }
    }
    return parts.length ? parts.join('\n') : null;
  }

  /**
   * Could this pull request have changed the tests? Yes when it is in the tests repository (or none is
   * connected, so nothing says the tests live elsewhere); no for an application repository of its own.
   */
  private async testsHere(projectId: string, repo: string) {
    const tests = await this.services.testsRepo(projectId);
    return !tests || tests.toLowerCase() === repo.toLowerCase();
  }

  async require(projectId: string, id: string) {
    const pr = await this.repo.find(projectId, id);
    if (!pr) throw PrErrors.notFound();
    return pr;
  }
}

/** What a pull request changes, independent of its commits: the same diff gives the same value. */
function fingerprint(files: PullFile[]) {
  const h = createHash('sha256');
  for (const f of [...files].sort((a, b) => a.path.localeCompare(b.path)))
    h.update(`${f.path}\0${f.status}\0${f.patch ?? ''}\0`);
  return h.digest('hex');
}
