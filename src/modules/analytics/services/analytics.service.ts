import { Injectable } from '@nestjs/common';
import { ProjectErrors } from '../../projects/projects.errors';
import { ProjectMembersService } from '../../projects/services/project-members.service';
import { ProjectsService } from '../../projects/services/projects.service';
import { type Membership, Roles } from '../../workspaces/roles';
import type {
  AnalyticsOverviewQuery,
  QualityPreset,
} from '../dto/analytics.dto';
import { AnalyticsRepository } from '../repositories/analytics.repository';

const PRESET_WEIGHTS: Record<
  QualityPreset,
  { pass: number; auto: number; stab: number }
> = {
  balanced: { pass: 0.7, auto: 0.2, stab: 0.1 },
  manual: { pass: 0.85, auto: 0, stab: 0.15 },
  cicd: { pass: 0.6, auto: 0.25, stab: 0.15 },
};

function pct(part: number, total: number): number | null {
  if (total <= 0) return null;
  return Math.round((part / total) * 1000) / 10;
}

function roundPct(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 100);
}

/** Every UTC day from the window start to today, so charts cover the whole range, days without runs included. */
function windowDays(sinceIso: string): string[] {
  const out: string[] = [];
  const day = new Date(sinceIso);
  day.setUTCHours(0, 0, 0, 0);
  const today = new Date().toISOString().slice(0, 10);
  for (
    let d = day;
    d.toISOString().slice(0, 10) <= today;
    d = new Date(d.getTime() + 86_400_000)
  ) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

/** Pass and flaky rate over executed results (same definition as the overview). */
function rates(c: {
  passed: number;
  failed: number;
  flaky: number;
  blocked: number;
}) {
  const executed = c.passed + c.failed + c.flaky + c.blocked;
  return {
    executed,
    passRate: pct(c.passed, executed),
    flakyRate: pct(c.flaky, executed),
  };
}

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly repo: AnalyticsRepository,
    private readonly projects: ProjectsService,
    private readonly projectMembers: ProjectMembersService,
  ) {}

  async overview(membership: Membership, q: AnalyticsOverviewQuery) {
    const workspaceId = membership.workspaceId;
    if (q.projectId) {
      const p = await this.projects.findById(q.projectId);
      if (!p || p.workspaceId !== workspaceId || p.archivedAt !== null) {
        throw ProjectErrors.notFound();
      }
      const role = await this.projectMembers.roleIn(
        q.projectId,
        membership.userId,
        membership.role,
      );
      if (role === 'none') throw ProjectErrors.notFound();
    }

    const visibleToUserId = Roles.atLeast(membership.role, 'admin')
      ? undefined
      : membership.userId;

    const days = q.days ?? 30;
    const since = new Date(Date.now() - days * 86_400_000).toISOString();

    const [
      cases,
      runSum,
      rawKinds,
      rawKindDaily,
      rawFlaky,
      liveRuns,
      recentRuns,
      rawTrends,
      rawProjects,
    ] = await Promise.all([
      this.repo.caseStats(workspaceId, q.projectId, visibleToUserId),
      this.repo.runSummary(workspaceId, since, q.projectId, visibleToUserId),
      this.repo.runSummaryByKind(
        workspaceId,
        since,
        q.projectId,
        visibleToUserId,
      ),
      this.repo.dailyTrendsByKind(
        workspaceId,
        since,
        q.projectId,
        visibleToUserId,
      ),
      this.repo.topFlaky(workspaceId, since, q.projectId, visibleToUserId, 10),
      this.repo.liveRuns(workspaceId, q.projectId, 5, visibleToUserId),
      this.repo.recentRuns(workspaceId, q.projectId, 10, visibleToUserId),
      this.repo.dailyTrends(workspaceId, since, q.projectId, visibleToUserId),
      this.repo.projectBreakdown(
        workspaceId,
        since,
        q.projectId,
        visibleToUserId,
      ),
    ]);

    // Per day, manual and automated side by side; days without runs are zero, so the axis spans the window.
    const calendar = windowDays(since);
    const emptyDay = () => ({
      runs: 0,
      passed: 0,
      failed: 0,
      flaky: 0,
      blocked: 0,
      skipped: 0,
    });
    const byDay = new Map<
      string,
      {
        manual: ReturnType<typeof emptyDay>;
        automated: ReturnType<typeof emptyDay>;
      }
    >();
    for (const r of rawKindDaily) {
      const day = byDay.get(r.date) ?? {
        manual: emptyDay(),
        automated: emptyDay(),
      };
      day[r.kind] = {
        runs: r.runs,
        passed: r.passed,
        failed: r.failed,
        flaky: r.flaky,
        blocked: r.blocked,
        skipped: r.skipped,
      };
      byDay.set(r.date, day);
    }
    const dailyByKind = calendar.map((date) => {
      const v = byDay.get(date) ?? {
        manual: emptyDay(),
        automated: emptyDay(),
      };
      return {
        date,
        manual: { ...v.manual, ...rates(v.manual) },
        automated: { ...v.automated, ...rates(v.automated) },
      };
    });

    const topFlaky = rawFlaky.map((f) => ({
      title: f.title,
      caseCode: f.caseCode,
      projectKey: f.projectKey,
      projectName: f.projectName,
      executed: f.executed,
      flaky: f.flaky,
      flakyRate: pct(f.flaky, f.executed) ?? 0,
    }));

    const executed =
      (runSum?.passed ?? 0) +
      (runSum?.failed ?? 0) +
      (runSum?.flaky ?? 0) +
      (runSum?.blocked ?? 0);

    // Manual and automated runs are reported apart, so one kind's numbers never hide the other's.
    const kindStats = (kind: 'manual' | 'automated') => {
      const r = rawKinds.find((k) => k.kind === kind);
      const kPassed = r?.passed ?? 0;
      const kFailed = r?.failed ?? 0;
      const kFlaky = r?.flaky ?? 0;
      const kBlocked = r?.blocked ?? 0;
      const kExecuted = kPassed + kFailed + kFlaky + kBlocked;
      return {
        totalRuns: r?.totalRuns ?? 0,
        passedRuns: r?.passedRuns ?? 0,
        failedRuns: r?.failedRuns ?? 0,
        passed: kPassed,
        failed: kFailed,
        skipped: r?.skipped ?? 0,
        flaky: kFlaky,
        blocked: kBlocked,
        retest: r?.retest ?? 0,
        executed: kExecuted,
        passRate: pct(kPassed, kExecuted),
        flakyRate: pct(kFlaky, kExecuted),
        avgDurationMs: r?.avgDurationMs ?? 0,
      };
    };
    const byKind = {
      manual: kindStats('manual'),
      automated: kindStats('automated'),
    };

    const trendByDay = new Map(rawTrends.map((d) => [d.date, d]));
    const trends = calendar.map((date) => {
      const d = trendByDay.get(date) ?? {
        date,
        runs: 0,
        passed: 0,
        failed: 0,
        skipped: 0,
        flaky: 0,
        blocked: 0,
        avgDurationMs: 0,
      };
      // the same definition everywhere: passed over executed (passed, failed, flaky, blocked)
      const dayExec = d.passed + d.failed + d.flaky + d.blocked;
      return {
        ...d,
        passRate: pct(d.passed, dayExec),
      };
    });

    const projects = rawProjects.map((p) => {
      const pExec = p.passed + p.failed + p.flaky + p.blocked;
      return {
        id: p.id,
        key: p.key,
        name: p.name,
        color: p.color,
        testCases: p.testCases,
        automated: p.automated,
        automationRate: pct(p.automated, p.testCases) ?? 0,
        runs: p.runs,
        passRate: pct(p.passed, pExec),
        flakyRate: pct(p.flaky, pExec) ?? 0,
        avgDurationMs: p.avgDurationMs,
      };
    });

    const passed = runSum?.passed ?? 0;
    const failed = runSum?.failed ?? 0;
    const skipped = runSum?.skipped ?? 0;
    const flaky = runSum?.flaky ?? 0;
    const blocked = runSum?.blocked ?? 0;
    const retest = runSum?.retest ?? 0;
    const untested = runSum?.untested ?? 0;
    const executedTotal = passed + failed + flaky + skipped + blocked + retest;

    const passRate = pct(passed, executed);
    const automationRate = pct(cases.automatedCases, cases.totalCases) ?? 0;
    const flakyRate = pct(flaky, executed) ?? 0;
    const preset: QualityPreset = q.preset ?? 'balanced';
    const weights = PRESET_WEIGHTS[preset];
    const stability = Math.round(Math.max(0, 100 - flakyRate * 5) * 10) / 10;
    const passContrib =
      passRate !== null ? Math.round(passRate * weights.pass * 10) / 10 : 0;
    const autoContrib = Math.round(automationRate * weights.auto * 10) / 10;
    const stabContrib = Math.round(stability * weights.stab * 10) / 10;

    const qualityScore =
      passRate === null
        ? null
        : {
            score: Math.min(
              100,
              Math.max(0, Math.round(passContrib + autoContrib + stabContrib)),
            ),
            preset,
            passRate,
            automationRate,
            flakyRate,
            stability,
            passContrib,
            autoContrib,
            stabContrib,
            weights,
          };

    return {
      days,
      summary: {
        totalCases: cases.totalCases,
        automatedCases: cases.automatedCases,
        manualCases: cases.totalCases - cases.automatedCases,
        failingCases: cases.failingCases,
        flakyCases: cases.flakyCases,
        automationRate,
        totalRuns: runSum?.totalRuns ?? 0,
        passedRuns: runSum?.passedRuns ?? 0,
        failedRuns: runSum?.failedRuns ?? 0,
        activeRuns: runSum?.activeRuns ?? 0,
        passRate,
        flakyRate,
        avgDurationMs: runSum?.avgDurationMs ?? 0,
      },
      qualityScore,
      byKind,
      dailyByKind,
      topFlaky,
      distribution: {
        executedTotal,
        passed,
        passedPct: roundPct(passed, executedTotal),
        failed,
        failedPct: roundPct(failed, executedTotal),
        skipped,
        skippedPct: roundPct(skipped, executedTotal),
        flaky,
        flakyPct: roundPct(flaky, executedTotal),
        blocked,
        blockedPct: roundPct(blocked, executedTotal),
        retest,
        retestPct: roundPct(retest, executedTotal),
        untested,
      },
      liveRuns,
      recentRuns,
      trends,
      projects,
    };
  }
}
