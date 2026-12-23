import { Inject, Injectable } from '@nestjs/common';
import { type AuthConfig, authConfig } from '../../../config/auth.config';
import { COVERAGE_REASON } from '../impact';
import { CiConnectionsService } from '../../executions/services/ci-connections.service';
import { GithubRepoClient } from '../../automation/github-repo-client';
import { PrErrors } from '../pr-impact.errors';
import { PrImpactRepository } from '../repositories/pr-impact.repository';
import { PrImpactService } from './pr-impact.service';
import { PrSettingsService } from './pr-settings.service';

const escapeRegex = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** "@PAY-1" in a comment would notify a GitHub user of that name. */
const quiet = (text: string) => text.replace(/@/g, '@​');
const minutes = (ms: number | null) =>
  ms === null
    ? null
    : ms < 60_000
      ? `${Math.max(1, Math.round(ms / 1000))} s`
      : `${Math.round(ms / 60_000)} min`;
const BADGE = { low: '🟢 Low', medium: '🟡 Medium', high: '🔴 High' } as const;

/** What a person does with an analysis: run the affected tests, or tell the pull request about it. */
@Injectable()
export class PrActionsService {
  constructor(
    private readonly repo: PrImpactRepository,
    private readonly prs: PrImpactService,
    private readonly connections: CiConnectionsService,
    private readonly github: GithubRepoClient,
    private readonly settings: PrSettingsService,
    @Inject(authConfig.KEY) private readonly auth: AuthConfig,
  ) {}

  /**
   * Runs the scripts of the affected tests in CI (one run).
   * Pull request of the tests repository: on its branch, which carries the new code.
   * Pull request of another repository (a service's): its branch does not exist in the tests repository, so
   * the workflow runs on the tests repository's default branch, against whatever the workflow tests.
   */
  async run(projectId: string, id: string, userId: string) {
    const pr = await this.prs.require(projectId, id);
    const analysis = await this.repo.latestAnalysis(id);
    if (!analysis) throw PrErrors.notAnalyzed();
    // only the tests that are likely affected; the same-module ones are left to a full run
    const tests = (await this.repo.impacted(analysis.id)).filter(
      (t) => t.kind === 'direct',
    );
    const scripts = await this.repo.scriptPathsOf(
      projectId,
      tests.map((t) => t.testCaseId),
    );
    const paths = [...new Set(scripts.map((s) => s.path))];
    if (!paths.length) throw PrErrors.noScripts();
    await this.prs.access(projectId, pr);
    const testsRepo = await this.connections.repoAccess(projectId);
    const separate =
      !!testsRepo &&
      `${testsRepo.owner}/${testsRepo.repo}`.toLowerCase() !==
        pr.repo.toLowerCase();
    // Playwright reads each argument as a pattern for the file path: one argument can name several files
    const started = await this.prs.onGithub(() =>
      this.connections.trigger(
        projectId,
        separate ? {} : { branch: pr.branch },
        userId,
        { spec: paths.map(escapeRegex).join('|') },
      ),
    );
    const covered = new Set(scripts.map((s) => s.caseId));
    return {
      triggered: true,
      /** false: the tests ran on the tests repository's default branch, not on the pull request's code */
      onPullBranch: !separate,
      scripts: paths.length,
      testsWithoutScript: tests.filter((t) => !covered.has(t.testCaseId))
        .length,
      runId: started.runId,
      actionsUrl: started.actionsUrl,
    };
  }

  /**
   * Marks the analyzed commit on GitHub. An analysis is a hint, so it never reports failure. By default it is
   * success and its description names what is left to review (a pending check nobody resolves holds a merge
   * forever or teaches people to ignore it). A project that asks to block the merge gets pending while a
   * proposed test is undecided or a cross-repository warning remains.
   */
  async status(projectId: string, id: string) {
    const pr = await this.prs.require(projectId, id);
    const detail = await this.prs.get(projectId, id);
    const analysis = await this.repo.latestAnalysis(id);
    if (!detail.analysis || !analysis) throw PrErrors.notAnalyzed();
    const a = detail.analysis;
    const access = await this.prs.access(projectId, pr);
    const undecided = a.proposed.filter((p) => p.status === 'proposed').length;
    // a repository that relies on the changed contract has no pull request yet, or one side is merged alone
    const waiting = detail.warnings.filter((w) =>
      ['missing_pull_request', 'half_merged', 'mismatch'].includes(w.kind),
    ).length;
    const { blockMerge } = await this.settings.get(projectId);
    const state =
      blockMerge && (undecided || waiting)
        ? ('pending' as const)
        : ('success' as const);
    const description = [
      `Risk ${a.riskScore}/100`,
      `${a.selectedTests} of ${a.totalTests} tests affected`,
      undecided ? `${undecided} proposed tests to review` : '',
      waiting
        ? `${waiting} cross-repository warning${waiting === 1 ? '' : 's'}`
        : '',
    ]
      .filter(Boolean)
      .join(' · ');
    await this.prs.onGithub(() =>
      this.github.setStatus(access, analysis.headSha, {
        state,
        description,
        context: 'veriqa/impact',
        targetUrl: `${this.auth.appUrl}/pull-requests?project=${projectId}`,
      }),
    );
    return { state, description, sha: analysis.headSha };
  }

  /** One comment per pull request: posting again edits it. */
  async comment(projectId: string, id: string) {
    const pr = await this.prs.require(projectId, id);
    const detail = await this.prs.get(projectId, id);
    const analysis = await this.repo.latestAnalysis(id);
    if (!detail.analysis || !analysis) throw PrErrors.notAnalyzed();
    const a = detail.analysis;
    const access = await this.prs.access(projectId, pr);

    const smart = minutes(a.smartDurationMs);
    const full = minutes(a.fullDurationMs);
    const likely = a.tests.filter((t) => t.kind === 'direct');
    const gaps = a.files.filter((f) => !f.covered).slice(0, 5);
    const body = [
      '### Veriqa impact analysis',
      `**Risk: ${BADGE[a.riskLevel]} (${a.riskScore}/100)**`,
      a.summary ? `\n${quiet(a.summary)}` : '',
      ...(detail.changeSet
        ? [
            '\n**Part of a change set**',
            ...detail.changeSet.members.map(
              (m) =>
                `- [${quiet(m.repo)} #${m.number}](${m.url}) ${quiet(m.title)} — ${m.state}`,
            ),
          ]
        : []),
      ...(detail.warnings.length
        ? [
            '\n**Watch out**',
            ...detail.warnings.map((w) => `- ⚠️ ${quiet(w.message)}`),
          ]
        : []),
      ...(a.changes.length
        ? [
            '\n**What changed**',
            ...a.changes.map((c) => {
              const tests = c.covered
                .map((x) => `\`${quiet(x.code)}\``)
                .join(', ');
              return `- ${quiet(c.title)} — ${tests ? `checked by ${tests}` : '**no test yet**'}`;
            }),
          ]
        : []),
      '\n**Why**',
      ...a.factors
        .filter((f) => f.weight > 0)
        .map((f) => `- ${quiet(f.label)} (+${f.weight})`),
      `\n**Run ${a.selectedTests} of ${a.totalTests} tests**${smart && full ? ` — about ${smart} instead of ${full}` : ''}`,
      ...a.tests
        .filter((t) => t.kind === 'direct')
        .slice(0, 15)
        .map(
          (t) =>
            `- \`${quiet(t.code)}\` ${quiet(t.title)} — ${quiet(t.reason)}`,
        ),
      likely.length > 15 ? `- … and ${likely.length - 15} more` : '',
      a.tests.length > likely.length
        ? `\n${a.tests.length - likely.length} more tests are related (same services, or services that depend on them) but the change does not mention them.`
        : '',
      a.proposed.filter((p) => p.status !== 'rejected').length
        ? `\n**${a.proposed.filter((p) => p.status !== 'rejected').length} new tests proposed for what no test covers**`
        : '',
      ...a.proposed
        .filter((p) => p.status !== 'rejected')
        .slice(0, 8)
        .map(
          (p) =>
            `- ${quiet(p.title)}${p.status === 'accepted' ? ' ✅ added' : ''}`,
        ),
      gaps.length && !a.changes.length ? '\n**No matching test for**' : '',
      ...(a.changes.length ? [] : gaps.map((f) => `- \`${f.path}\``)),
      a.tests.some((t) => t.reason.startsWith(COVERAGE_REASON))
        ? '\n<sub>Partly measured by code coverage, the rest matched by names — a hint, not a guarantee.</sub>'
        : '\n<sub>Matched by names, not by code coverage — a hint, not a guarantee.</sub>',
    ]
      .filter((l) => l !== '')
      .join('\n');

    const existing = analysis.botCommentId;
    const posted = await this.prs.onGithub(async () => {
      if (existing) {
        await this.github.updateComment(access, existing, body);
        return existing;
      }
      return this.github.addComment(access, pr.number, body);
    });
    if (posted !== existing)
      await this.repo.updateAnalysis(analysis.id, { botCommentId: posted });
    return this.prs.get(projectId, id);
  }
}
