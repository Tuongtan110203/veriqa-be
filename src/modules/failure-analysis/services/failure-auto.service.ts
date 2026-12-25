import { Injectable, Logger } from '@nestjs/common';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { Roles } from '../../workspaces/roles';
import { FailureClustersRepository } from '../repositories/failure-clusters.repository';
import { FailureAnalysisService } from './failure-analysis.service';
import { FailureClusteringService } from './failure-clustering.service';

/**
 * When a CI run finishes with failures (called by ingest, not awaited by it): they are grouped into clusters right away (free, no AI), so the page and
 * the run show them without anyone pressing "Analyze failures". If the project switched it on, the AI then explains
 * the new groups too, as many as the project allows per run, in the name of the admin who switched it on (their AI turns), while they are still an admin.
 */
@Injectable()
export class FailureAutoService {
  private readonly log = new Logger(FailureAutoService.name);
  private readonly busy = new Set<string>();

  constructor(
    private readonly clustering: FailureClusteringService,
    private readonly analysis: FailureAnalysisService,
    private readonly repo: FailureClustersRepository,
    private readonly notifications: NotificationsService,
  ) {}

  /** Never throws: a finished run must not fail because of its analysis. */
  async afterRun({
    projectId,
    runId,
    failed,
  }: {
    projectId: string;
    runId: string;
    failed: number;
  }) {
    if (!failed || this.busy.has(runId)) return;
    this.busy.add(runId);
    try {
      const clusters = await this.clustering.clusterRunFailures(
        projectId,
        runId,
      );
      if (!clusters.length) return;
      const owner = await this.repo.autoOwner(projectId);
      if (
        !owner ||
        owner.role === 'none' ||
        !Roles.atLeast(owner.role, 'admin')
      )
        return;
      const waiting = clusters.filter((c) => !c.aiJobId).slice(0, owner.limit);
      let explained = 0;
      for (const c of waiting) {
        try {
          await this.analysis.analyzeCluster(
            { ...owner, role: owner.role },
            projectId,
            c.id,
          );
          explained++;
        } catch (e) {
          // out of AI turns, AI not set up…: the groups are there, a person can analyze later
          this.log.warn(
            `FA-${c.number} not explained by the AI — ${String(e)}`,
          );
          break;
        }
      }
      if (explained)
        await this.notifications.send({
          projectId,
          kind: 'ai',
          event: 'ai_finished',
          title: 'Failures of a CI run were analyzed',
          body: `${explained} root causes`,
          href: `/failure-analysis?project=${projectId}&run=${runId}`,
        });
    } catch (e) {
      this.log.warn(`Run ${runId} failures not grouped — ${String(e)}`);
    } finally {
      this.busy.delete(runId);
    }
  }
}
