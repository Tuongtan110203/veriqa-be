import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { text } from 'node:stream/consumers';
import {
  GithubRepoClient,
  GithubRepoError,
  type RepoRef,
} from '../../automation/github-repo-client';
import { SPEC_PATH } from '../../automation/dto/scripts.dto';
import { CiConnectionsService } from '../../executions/services/ci-connections.service';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { FileStorage } from '../../storage/file-storage';
import type { Membership } from '../../workspaces/roles';
import { HealErrors } from '../healing.errors';
import {
  brokenLocator,
  excerpt,
  failingLine,
  safeLocator,
  swapLocator,
  matchingLines,
  ranOutOfTime,
  repoPath,
} from '../locator';
import {
  HealingRepository,
  type HealStatus,
} from '../repositories/healing.repository';
import { HealingAnalysisService } from './healing-analysis.service';

type Access = RepoRef & { defaultBranch: string };

const SCAN_DAYS = 14;
/** Failing tests one scan reads, and how many new suggestions it may add. */
const SCAN_TESTS = 300;
const SCAN_RESULTS = 30;
/** One scan asks the AI about this many failures at most, so a bad day does not burn the budget. */
const SCAN_AI_CALLS = 5;
const MAX_SNAPSHOT_BYTES = 300_000;
const PAGE_SIZE = 100;

export const POLICY_DEFAULTS: Required<PolicyPatch> = {
  mode: 'suggest',
  autoApplyMinConfidence: 0.95,
  requireRerun: true,
  openPullRequest: true,
  autoScan: false,
};

/** What went wrong in a test, from the step it was in when the error itself does not say. */
const reason = (r: {
  errorMessage: string | null;
  failedSteps: string | null;
}) =>
  ranOutOfTime(r.errorMessage)
    ? `${r.errorMessage}\n${r.failedSteps ?? ''}`
    : r.errorMessage;

type Broken = {
  filePath: string;
  suiteName: string | null;
  title: string;
  brokenLocator: string;
};
type Suggested = Awaited<ReturnType<HealingRepository['suggestions']>>[number];
type ScanResult = {
  scanned: number;
  created: number;
  analyzed: number;
  autoApplied: number;
  removed: number;
  note: string | null;
};

/** One test that lost one locator, whatever run, browser or retry it was seen in. */
const keyOf = (b: Broken) =>
  JSON.stringify([b.filePath, b.suiteName, b.title, b.brokenLocator]);

export type PolicyPatch = {
  mode?: 'off' | 'suggest' | 'auto_apply';
  autoApplyMinConfidence?: number;
  requireRerun?: boolean;
  openPullRequest?: boolean;
  autoScan?: boolean;
};

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Failed tests whose locator no longer finds its element: suggestions, review, and the pull request that fixes them. */
@Injectable()
export class HealingService {
  private readonly scans = new Map<string, Promise<void>>();

  constructor(
    private readonly repo: HealingRepository,
    private readonly analysis: HealingAnalysisService,
    private readonly connections: CiConnectionsService,
    private readonly github: GithubRepoClient,
    private readonly storage: FileStorage,
    private readonly notifications: NotificationsService,
  ) {}

  // ── policy ──
  async policy(projectId: string) {
    const row = await this.repo.policy(projectId);
    return row
      ? {
          mode: row.mode,
          autoApplyMinConfidence: row.autoApplyMinConfidence,
          requireRerun: row.requireRerun,
          openPullRequest: row.openPullRequest,
          autoScan: row.autoScan,
        }
      : { ...POLICY_DEFAULTS };
  }

  async setPolicy(projectId: string, userId: string, patch: PolicyPatch) {
    await this.repo.savePolicy(projectId, { ...patch, updatedBy: userId });
    return this.policy(projectId);
  }

  // ── reading ──
  /** The number of pages follows from `counts` (of the chosen status, or all together). */
  async list(
    projectId: string,
    status?: HealStatus[],
    page = 1,
    pageSize = PAGE_SIZE,
  ) {
    const [items, counts] = await Promise.all([
      this.repo.list(projectId, status, { page, pageSize }),
      this.repo.counts(projectId),
    ]);
    return {
      items: items.map((i) => ({
        ...i,
        topConfidence: i.topConfidence,
      })),
      counts: {
        pending_review: counts.pending_review ?? 0,
        auto_applied: counts.auto_applied ?? 0,
        approved: counts.approved ?? 0,
        rejected: counts.rejected ?? 0,
      },
    };
  }

  async get(projectId: string, id: string) {
    const row = await this.repo.find(projectId, id);
    if (!row) throw HealErrors.notFound();
    const candidates = await this.repo.candidates(id);
    const { event } = row;
    const verification = event.verifiedRunId
      ? await this.repo.verification(event.verifiedRunId)
      : undefined;
    const snap = event.domSnapshotId
      ? await this.repo.snapshotOf(event.resultId)
      : undefined;
    const snapshot = snap
      ? await this.readText(snap.key).catch(() => null)
      : null;
    return {
      snapshot,
      verification: verification ?? null,
      id: event.id,
      status: event.status,
      testTitle: row.testTitle,
      caseCode: row.caseCode,
      browser: row.browser,
      runId: row.runId,
      resultId: event.resultId,
      filePath: event.filePath,
      line: event.line,
      brokenLocator: event.brokenLocator,
      cause: event.cause,
      evidence: event.evidence as string[],
      error: row.errorMessage,
      hasSnapshot: !!event.domSnapshotId,
      candidates: candidates.map((c) => ({
        id: c.id,
        rank: c.rank,
        locator: c.locator,
        strategy: c.strategy,
        confidence: c.confidence,
        rationale: c.rationale,
        snapshotLines: snapshot ? matchingLines(c.locator, snapshot) : [],
      })),
      chosenCandidateId: event.chosenCandidateId,
      pull: row.pullNumber
        ? {
            number: row.pullNumber,
            url: row.pullUrl,
            state: row.pullState,
            branch: row.pullBranch,
          }
        : null,
      reviewedAt: event.reviewedAt,
      createdAt: event.createdAt,
    };
  }

  // ── finding failures ──
  /**
   * Looks at the tests that fail in the project's CI; the ones that lost a locator get a suggestion, one each.
   * One scan at a time per project: two at once would suggest everything twice.
   */
  scan(m: Membership, projectId: string): Promise<ScanResult> {
    const before = this.scans.get(projectId) ?? Promise.resolve();
    const scan = before.then(() => this.lookForBroken(m, projectId));
    const settled = scan.then(
      () => undefined,
      () => undefined,
    );
    this.scans.set(projectId, settled);
    void settled.then(() => {
      if (this.scans.get(projectId) === settled) this.scans.delete(projectId);
    });
    return scan;
  }

  private async lookForBroken(
    m: Membership,
    projectId: string,
  ): Promise<ScanResult> {
    const policy = await this.policy(projectId);
    if (policy.mode === 'off') throw HealErrors.off();
    // a lost token only means nothing can be looked up in the repository
    const access = await this.connections
      .repoAccess(projectId)
      .catch(() => null);
    const branch = access?.defaultBranch ?? null;
    const since = new Date(Date.now() - SCAN_DAYS * 86_400_000).toISOString();
    const tests = await this.repo.failingTests(
      projectId,
      since,
      branch,
      SCAN_TESTS,
    );
    const inRepo = this.fileCheck(access);
    const failing = new Map<string, (typeof tests)[number] & Broken>();
    for (const f of tests) {
      const brokenAt = brokenLocator(reason(f));
      const filePath = repoPath(f.filePath);
      if (!brokenAt || !SPEC_PATH.test(filePath)) continue;
      const found = { ...f, filePath, brokenLocator: brokenAt };
      const key = keyOf(found);
      // another browser or branch, or a test file that was deleted since
      if (!failing.has(key) && (await inRepo(filePath)))
        failing.set(key, found);
    }

    const outdated: string[] = [];
    /** earlier scans had no AI turns left for these */
    const waiting: string[] = [];
    const known = new Set<string>();
    const groups = new Map<string, Suggested[]>();
    for (const s of await this.repo.suggestions(projectId, branch)) {
      const key = keyOf(s);
      groups.set(key, [...(groups.get(key) ?? []), s]);
    }
    for (const [key, group] of groups) {
      const pending = group.filter((s) => s.status === 'pending_review');
      let decided = false;
      if (pending.length || failing.has(key))
        for (const s of group) decided ||= await this.stands(access, s);
      const best = pending.find((s) => s.analyzed) ?? pending[0];
      const keep =
        !decided &&
        best &&
        (failing.has(key) ||
          (!best.passedSince && (await inRepo(best.filePath))));
      if (decided || keep) known.add(key);
      if (keep && !best.analyzed) waiting.push(best.id);
      outdated.push(
        ...pending.filter((s) => !keep || s !== best).map((s) => s.id),
      );
    }
    await this.repo.removePending(outdated);

    const added: string[] = [];
    for (const [key, f] of failing) {
      if (added.length >= SCAN_RESULTS) break;
      if (known.has(key)) continue;
      added.push(
        await this.repo.insert({
          projectId,
          resultId: f.id,
          testCaseId: f.testCaseId,
          scriptId:
            (await this.repo.scriptIdOfPath(projectId, f.filePath)) ?? null,
          filePath: f.filePath,
          line: failingLine(f.stackTrace, f.filePath),
          brokenLocator: f.brokenLocator,
        }),
      );
    }

    let analyzed = 0;
    let autoApplied = 0;
    let note: string | null = null;
    for (const id of [...added, ...waiting].slice(0, SCAN_AI_CALLS)) {
      const out = await this.suggest(m, projectId, id);
      if (out !== 'done') {
        note = out;
        break;
      }
      analyzed++;
      if (policy.mode === 'auto_apply')
        if (await this.autoApply(m, projectId, id, policy)) autoApplied++;
    }
    return {
      scanned: tests.length,
      created: added.length,
      analyzed,
      autoApplied,
      removed: outdated.length,
      note,
    };
  }

  /**
   * Has a person (or auto-apply) already dealt with this locator? A fix stands until the test has passed and breaks
   * again, or its pull request was closed without merging; a rejection stands for two weeks at least.
   */
  private async stands(access: Access | null, s: Suggested) {
    if (s.status === 'pending_review') return false;
    if (s.status === 'rejected')
      return (
        !s.passedSince ||
        (!!s.reviewedAt &&
          Date.now() - Date.parse(s.reviewedAt) < SCAN_DAYS * 86_400_000)
      );
    if (s.passedSince) return false;
    let state = s.pullState;
    if (access && s.pullId && s.pullNumber && state === 'open') {
      const now = await this.github
        .getPull(access, s.pullNumber)
        .catch(() => null);
      if (now && now.state !== state) {
        state = now.state;
        await this.repo.setPullState(s.pullId, now.state);
      }
    }
    return state !== 'closed';
  }

  /** Is the test file still in the repository? Yes when nobody can tell: no repository, GitHub does not answer. */
  private fileCheck(access: Access | null) {
    const seen = new Map<string, Promise<boolean>>();
    let paths: Promise<string[]> | undefined;
    const look = async (path: string) => {
      if (!access) return true;
      try {
        paths ??= this.github
          .listFiles(access, access.defaultBranch)
          .then((files) => files.map((f) => f.path));
        if ((await paths).some((p) => p === path || p.endsWith(`/${path}`)))
          return true;
        // GitHub cuts the list of a very big repository
        return (
          (await this.github.readFile(access, path, access.defaultBranch)) !==
          null
        );
      } catch {
        return true;
      }
    };
    return (path: string) => {
      if (!seen.has(path)) seen.set(path, look(path));
      return seen.get(path)!;
    };
  }

  /** Runs the AI again for one suggestion (after a failed or skipped call). */
  async analyze(m: Membership, projectId: string, id: string) {
    const row = await this.repo.find(projectId, id);
    if (!row) throw HealErrors.notFound();
    if (row.event.status !== 'pending_review') throw HealErrors.notPending();
    const out = await this.suggest(m, projectId, id);
    if (out !== 'done') throw HealErrors.aiFailed(out);
    return this.get(projectId, id);
  }

  /** 'done' or the reason the AI could not help. */
  private async suggest(m: Membership, projectId: string, id: string) {
    const row = await this.repo.find(projectId, id);
    if (!row) throw HealErrors.notFound();
    const { event } = row;
    const result = await this.repo.result(projectId, event.resultId);
    const snap = await this.repo.snapshotOf(event.resultId);
    const snapshot = snap ? await this.readText(snap.key) : null;
    const source = await this.sourceText(projectId, event);
    const out = await this.analysis.run(m, projectId, {
      eventId: id,
      broken: event.brokenLocator,
      message: result ? reason(result) : null,
      source,
      snapshot,
    });
    if (out.status !== 'done') return out.note;
    await this.repo.replaceCandidates(
      id,
      out.suggestion.candidates.map((c, i) => ({
        rank: i + 1,
        locator: c.locator,
        strategy: c.strategy,
        confidence: c.confidence,
        rationale: c.rationale,
      })),
    );
    await this.repo.update(id, {
      cause: out.suggestion.cause,
      evidence: out.suggestion.evidence,
      aiJobId: out.jobId,
      domSnapshotId: snap?.id ?? null,
    });
    return 'done';
  }

  /** The lines around the failure, from the repository when it is connected, else from the script Veriqa wrote. */
  private async sourceText(
    projectId: string,
    event: { filePath: string; line: number | null },
  ) {
    try {
      const access = await this.connections.repoAccess(projectId);
      if (!access) return '(the test file is not available)';
      const file = await this.readSource(access, event.filePath);
      return file
        ? excerpt(file.content, event.line)
        : '(the test file is not available)';
    } catch {
      return '(the test file is not available)';
    }
  }

  private async readText(key: string) {
    const obj = await this.storage.get(key);
    if (!obj || obj.size > MAX_SNAPSHOT_BYTES) return null;
    obj.body.setEncoding('utf8');
    return text(obj.body);
  }

  private async readSource(access: Access, filePath: string) {
    const direct = await this.github.readFile(
      access,
      filePath,
      access.defaultBranch,
    );
    if (direct !== null) return { path: filePath, content: direct };
    // the report may name the file from a sub-folder of the repository
    const files = await this.github.listFiles(access, access.defaultBranch);
    const hit = files.find(
      (f) => f.path.endsWith(`/${filePath}`) && SPEC_PATH.test(f.path),
    );
    if (!hit) return null;
    const content = await this.github.readFile(
      access,
      hit.path,
      access.defaultBranch,
    );
    return content === null ? null : { path: hit.path, content };
  }

  // ── review ──
  async reject(projectId: string, id: string, userId: string) {
    const row = await this.repo.find(projectId, id);
    if (!row) throw HealErrors.notFound();
    if (row.event.status !== 'pending_review') throw HealErrors.notPending();
    await this.repo.update(id, {
      status: 'rejected',
      reviewedBy: userId,
      reviewedAt: new Date().toISOString(),
    });
    return this.get(projectId, id);
  }

  /** The person picks a locator (the best one by default); Veriqa opens a pull request that swaps it in. */
  async approve(
    projectId: string,
    id: string,
    userId: string,
    candidateId?: string,
  ) {
    const row = await this.repo.find(projectId, id);
    if (!row) throw HealErrors.notFound();
    if (row.event.status !== 'pending_review') throw HealErrors.notPending();
    const candidates = await this.repo.candidates(id);
    const chosen = candidateId
      ? candidates.find((c) => c.id === candidateId)
      : candidates[0];
    if (!chosen) {
      throw candidateId
        ? HealErrors.candidateNotFound()
        : HealErrors.noCandidates();
    }
    const policy = await this.policy(projectId);
    const pullId = policy.openPullRequest
      ? await this.openPull(projectId, row.event, chosen, row.testTitle)
      : null;
    await this.repo.update(id, {
      status: 'approved',
      chosenCandidateId: chosen.id,
      pullRequestId: pullId,
      reviewedBy: userId,
      reviewedAt: new Date().toISOString(),
    });
    if (pullId) {
      await this.notifications.send({
        projectId,
        except: userId,
        event: 'workspace',
        kind: 'info',
        title: 'A self-healing pull request was opened',
        body: `${row.testTitle} · locator updated to ${chosen.locator}`,
        href: '/self-healing',
      });
    }
    return this.get(projectId, id);
  }

  /** Auto-apply: the best candidate is sure enough, so the pull request opens without a person (they still merge it). */
  private async autoApply(
    m: Membership,
    projectId: string,
    id: string,
    policy: Awaited<ReturnType<HealingService['policy']>>,
  ) {
    const row = await this.repo.find(projectId, id);
    const top = (await this.repo.candidates(id))[0];
    if (!row || !top || top.confidence < policy.autoApplyMinConfidence)
      return false;
    try {
      const pullId = policy.openPullRequest
        ? await this.openPull(projectId, row.event, top, row.testTitle)
        : null;
      await this.repo.update(id, {
        status: 'auto_applied',
        chosenCandidateId: top.id,
        pullRequestId: pullId,
        reviewedBy: m.userId,
        reviewedAt: new Date().toISOString(),
      });
      if (pullId && policy.requireRerun)
        await this.verify(projectId, id, m.userId).catch(() => undefined);
      return true;
    } catch {
      // the suggestion stays in the queue for a person
      return false;
    }
  }

  /** Dispatches the project's workflow for this one file on the fix's branch. */
  async verify(
    projectId: string,
    id: string,
    userId: string,
    browser?: string,
  ) {
    const row = await this.repo.find(projectId, id);
    if (!row) throw HealErrors.notFound();
    if (!row.pullBranch) throw HealErrors.notApplied();
    const started = await this.onGithub(() =>
      this.connections.trigger(projectId, { branch: row.pullBranch! }, userId, {
        spec: escapeRegex(row.event.filePath),
        // only sent when asked for: a workflow without this input refuses it
        ...(browser && { project: browser }),
      }),
    );
    await this.repo.update(id, { verifiedRunId: started.runId });
    return {
      triggered: true,
      runId: started.runId,
      actionsUrl: started.actionsUrl,
    };
  }

  private async openPull(
    projectId: string,
    event: {
      id: string;
      filePath: string;
      line: number | null;
      brokenLocator: string;
      cause: string | null;
      evidence: unknown;
    },
    chosen: { locator: string; confidence: number; rationale: string },
    testTitle: string,
  ) {
    const access = await this.connections.repoAccess(projectId);
    if (!access) throw HealErrors.repoNotConnected();
    const replacement = safeLocator(chosen.locator);
    if (!replacement) throw HealErrors.unsafeLocator();
    return this.onGithub(async () => {
      const file = await this.readSource(access, event.filePath);
      if (!file) throw HealErrors.fileNotFound(event.filePath);
      const swapped = swapLocator(
        file.content,
        event.brokenLocator,
        replacement,
        event.line,
      );
      if (!swapped) throw HealErrors.locatorNotInFile(file.path);
      const base = access.defaultBranch;
      const branch = `veriqa/heal-${randomBytes(3).toString('hex')}`;
      await this.github.createBranch(
        access,
        branch,
        await this.github.branchSha(access, base),
      );
      const name = file.path.split('/').pop()!;
      const title = `fix(test): update locator in ${name}`;
      const sha = await this.github.commitFile(
        access,
        branch,
        file.path,
        swapped.content,
        title,
      );
      const body = [
        `Veriqa found that \`${event.brokenLocator}\` no longer finds its element in **${testTitle}**.`,
        '',
        `\`${file.path}\` line ${swapped.line}`,
        '```diff',
        swapped.from.replace(/^/gm, '- '),
        `+ ${swapped.to}`,
        '```',
        `Confidence ${Math.round(chosen.confidence * 100)}%. ${chosen.rationale}`,
        event.cause ? `\n**Why it broke:** ${event.cause}` : '',
        '',
        'Review and run the test before merging.',
      ].join('\n');
      const pull = await this.github.openPull(access, {
        title,
        head: branch,
        base,
        body,
      });
      return this.repo.addPull({
        projectId,
        repo: `${access.owner}/${access.repo}`,
        number: pull.number,
        title,
        branch,
        baseBranch: base,
        headSha: sha || pull.headSha,
        authorLogin: pull.author,
        url: pull.url,
        state: pull.state,
        openedByVeriqa: true,
      });
    });
  }

  private async onGithub<T>(work: () => Promise<T>) {
    try {
      return await work();
    } catch (e) {
      if (e instanceof GithubRepoError)
        throw HealErrors.githubFailed(e.message);
      throw e;
    }
  }
}
