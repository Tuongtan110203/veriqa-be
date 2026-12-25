import { Injectable } from '@nestjs/common';
import { NotificationsService } from '../../notifications/services/notifications.service';
import type { Membership } from '../../workspaces/roles';
import type {
  FlakyState,
  ListFlakyTestsQuery,
} from '../dto/failure-analysis.dto';
import { FailureAnalysisErrors } from '../failure-analysis.errors';
import { passStreak, type RunOutcome, STABLE_AFTER } from '../flaky';
import { FailureClustersRepository } from '../repositories/failure-clusters.repository';
import { FlakyRepository } from '../repositories/flaky.repository';

type Row = Awaited<ReturnType<FlakyRepository['listFlaky']>>[number];

/** Flaky tests: the list, one test's history, who takes care of it, and quarantine. */
@Injectable()
export class FlakyService {
  constructor(
    private readonly flaky: FlakyRepository,
    private readonly clusters: FailureClustersRepository,
    private readonly notifications: NotificationsService,
  ) {}

  /** `counts` belongs to the state tabs, so it ignores the chosen state. */
  async list(
    projectId: string,
    query: ListFlakyTestsQuery & { userId?: string },
  ) {
    const rows = await this.flaky.listFlaky(projectId, {
      minScore: query.minScore,
      quarantinedOnly: query.quarantinedOnly,
    });
    const outcomes = await this.flaky.outcomes({
      projectId,
      caseIds: rows.map((r) => r.id),
    });
    // what somebody can act on at once comes first
    const all = rows
      .map((r) => this.item(r, outcomes.get(r.id) ?? []))
      .sort((a, b) => Number(b.readyToRelease) - Number(a.readyToRelease));
    const is: Record<FlakyState, (i: (typeof all)[number]) => boolean> = {
      active: (i) => !i.quarantinedAt,
      quarantined: (i) => !!i.quarantinedAt,
      ready: (i) => i.readyToRelease,
      mine: (i) => !!i.assignee && i.assignee.id === query.userId,
    };
    const shown = query.state ? all.filter(is[query.state]) : all;
    const from = (query.page - 1) * query.pageSize;
    return {
      items: shown.slice(from, from + query.pageSize),
      total: shown.length,
      counts: {
        all: all.length,
        active: all.filter(is.active).length,
        quarantined: all.filter(is.quarantined).length,
        ready: all.filter(is.ready).length,
        mine: all.filter(is.mine).length,
      },
    };
  }

  async get(projectId: string, caseId: string) {
    const [row] = await this.flaky.listFlaky(projectId, { caseId });
    if (!row) throw FailureAnalysisErrors.caseNotFound();
    const [outcomes, history, bugs, analysis] = await Promise.all([
      this.flaky.outcomes({ projectId, caseIds: [caseId] }),
      this.flaky.history(projectId, caseId),
      this.flaky.bugsOf(projectId, caseId),
      this.flaky.analysisOf(projectId, caseId),
    ]);
    return {
      ...this.item(row, outcomes.get(caseId) ?? []),
      history,
      bugs,
      analysis,
    };
  }

  private item(row: Row, runs: RunOutcome[]) {
    const streak = passStreak(runs);
    return {
      ...row,
      /** the last runs, newest first */
      recent: runs.map((r) =>
        r.status === 'passed' && r.retries > 0 ? 'flaky' : r.status,
      ),
      passStreak: streak,
      stableAfter: STABLE_AFTER,
      /** quarantined, and stable again: nothing speaks against releasing it */
      readyToRelease: !!row.quarantinedAt && streak >= STABLE_AFTER,
    };
  }

  async recompute(projectId: string) {
    return this.flaky.recomputeForProject(projectId);
  }

  async assign(
    m: Membership,
    projectId: string,
    caseId: string,
    assigneeId: string | null,
  ) {
    const [before] = await this.flaky.listFlaky(projectId, { caseId });
    if (!before) throw FailureAnalysisErrors.caseNotFound();
    if (
      assigneeId &&
      !(await this.clusters.isWorkspaceMember(m.workspaceId, assigneeId))
    )
      throw FailureAnalysisErrors.assigneeNotFound();
    await this.flaky.setAssignee(projectId, caseId, assigneeId);
    if (assigneeId && assigneeId !== before.assignee?.id)
      await this.notifications.send({
        projectId,
        to: [assigneeId],
        except: m.userId,
        kind: 'mention',
        event: 'assigned',
        title: 'A flaky test was assigned to you',
        body: `${before.code} ${before.title}`,
        href: flakyHref(projectId, caseId),
      });
    return this.get(projectId, caseId);
  }

  async quarantine(
    m: Membership,
    projectId: string,
    caseId: string,
    quarantined: boolean,
  ) {
    const exists = await this.flaky.caseExists(projectId, caseId);
    if (!exists) throw FailureAnalysisErrors.caseNotFound();
    return this.flaky.setQuarantine(
      projectId,
      caseId,
      quarantined ? m.userId : null,
    );
  }
}

export const flakyHref = (projectId: string, caseId: string) =>
  `/failure-analysis?project=${projectId}&tab=flaky&case=${caseId}`;
