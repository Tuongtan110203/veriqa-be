import { Injectable, Logger } from '@nestjs/common';
import { AppException } from '../../../common/app.exception';
import { endedAs, matchCiRuns } from '../ci-run-match';
import type { GithubWorkflowRun } from '../github-ci-client';
import { RunsRepository } from '../repositories/runs.repository';
import { CiConnectionsService } from './ci-connections.service';
import { IngestService } from './ingest.service';

const SHOWN = 5;

/**
 * Closes automated runs whose GitHub run is over. Normally the reporter does that; a job that was cancelled or broke
 * before (or while) the tests ran never tells us.
 */
@Injectable()
export class CiRunSyncService {
  private readonly log = new Logger(CiRunSyncService.name);

  constructor(
    private readonly connections: CiConnectionsService,
    private readonly runs: RunsRepository,
    private readonly ingest: IngestService,
  ) {}

  /** The latest GitHub runs, after bringing Veriqa's own open runs up to date with them. */
  async listRuns(projectId: string) {
    const github = await this.connections.listRuns(projectId);
    try {
      await this.closeEnded(projectId, github);
    } catch (e) {
      // the list is still worth showing; the next request tries again
      this.log.warn(`Sync of CI runs, project ${projectId}: ${String(e)}`);
    }
    return github.slice(0, SHOWN);
  }

  private async closeEnded(projectId: string, github: GithubWorkflowRun[]) {
    const open = await this.runs.openCiRuns(projectId);
    if (!open.length || !github.length) return;
    const taken = await this.runs.knownCiUrls(
      projectId,
      github.map((g) => g.url),
    );
    const pairs = matchCiRuns(open, github, taken);
    for (const run of open) {
      const match = pairs.get(run.id);
      if (!match) continue;
      const status = endedAs(run, match);
      if (status === null) continue;
      try {
        await this.ingest.finishRun(
          projectId,
          run.id,
          { status, finishedAt: match.updatedAt },
          { quiet: true },
        );
        if (run.ciUrl !== match.url)
          await this.runs.update(run.id, { ciUrl: match.url });
      } catch (e) {
        // the reporter, or another request, closed it first
        if (!(e instanceof AppException && e.code === 'RUN_CLOSED')) throw e;
      }
    }
  }
}
