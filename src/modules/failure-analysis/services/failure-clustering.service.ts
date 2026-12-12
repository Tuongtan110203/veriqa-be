import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { UnitOfWork } from '../../../db/database.module';
import { FailureAnalysisErrors } from '../failure-analysis.errors';
import { FailureClustersRepository } from '../repositories/failure-clusters.repository';

/**
 * Strips volatile tokens (UUIDs, timestamps, hex addresses, numbers, line/col) so
 * identical root-cause failures across runs hash to the same fingerprint.
 */
export function computeFailureFingerprint(
  errorMessage: string,
  stackTrace: string | null,
): string {
  const normError = errorMessage
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
      '<uuid>',
    )
    .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/g, '<ts>')
    .replace(/0x[0-9a-f]+/gi, '<hex>')
    .replace(/:\d+:\d+/g, ':<line>:<col>')
    .replace(/\b\d+\b/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);

  const topFrames = (stackTrace ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('at '))
    .slice(0, 2)
    .map((l) => l.replace(/:\d+:\d+/g, ':<line>:<col>'))
    .join('|');

  return createHash('sha256')
    .update(`${normError}::${topFrames}`)
    .digest('hex')
    .slice(0, 24);
}

@Injectable()
export class FailureClusteringService {
  constructor(
    private readonly clusters: FailureClustersRepository,
    private readonly uow: UnitOfWork,
  ) {}

  async clusterRunFailures(projectId: string, runId: string) {
    const exists = await this.clusters.runExists(projectId, runId);
    if (!exists) throw FailureAnalysisErrors.runNotFound();

    const failed = await this.clusters.listFailedResultsForRun(
      projectId,
      runId,
    );
    if (failed.length === 0) return [];

    const groups = new Map<
      string,
      {
        title: string;
        errorMessage: string;
        stackTrace: string | null;
        resultIds: string[];
      }
    >();

    for (const r of failed) {
      const errorMessage = r.errorMessage?.trim() || `${r.title} (${r.status})`;
      const stackTrace = r.stackTrace?.trim() || null;
      const fp = computeFailureFingerprint(errorMessage, stackTrace);
      let g = groups.get(fp);
      if (!g) {
        g = {
          title: errorMessage.split('\n')[0].slice(0, 120) || r.title,
          errorMessage,
          stackTrace,
          resultIds: [],
        };
        groups.set(fp, g);
      }
      g.resultIds.push(r.id);
    }

    return this.uow.run(async (tx) => {
      const result = [];
      for (const [fingerprint, g] of groups) {
        const cluster = await this.clusters.upsertCluster(
          {
            projectId,
            fingerprint,
            title: g.title,
            errorMessage: g.errorMessage,
            stackTrace: g.stackTrace,
            resultIds: g.resultIds,
          },
          tx,
        );
        result.push(cluster);
      }
      return result;
    });
  }
}
