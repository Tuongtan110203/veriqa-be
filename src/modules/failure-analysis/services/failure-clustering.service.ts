import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { UnitOfWork } from '../../../db/database.module';
import { FailureAnalysisErrors } from '../failure-analysis.errors';
import { FailureClustersRepository } from '../repositories/failure-clusters.repository';
import { NotificationsService } from '../../notifications/services/notifications.service';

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

/** Failures at least this alike (0-1) are one root cause even when their messages differ a little. */
export const SIMILAR_ENOUGH = 0.8;

const normalize = (text: string) =>
  text
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
      ' ',
    )
    .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/g, ' ')
    .replace(/0x[0-9a-f]+/gi, ' ')
    .replace(/\d+/g, ' ')
    .toLowerCase();

/** What two failures are compared on: the words of the first lines of the error, and where it was thrown. */
export function failureSignature(
  errorMessage: string,
  stackTrace: string | null,
) {
  const head = errorMessage
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(' ');
  const words = new Set(
    normalize(head)
      .split(/[^a-z_]+/)
      .filter((w) => w.length > 1),
  );
  const frame = (stackTrace ?? '')
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.startsWith('at '));
  // the file (and function) of the first frame, without line numbers
  const where = frame
    ? frame
        .replace(/:\d+(:\d+)?\)?$/, '')
        .replace(/^at\s+/, '')
        .replace(/[()]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()
    : null;
  return { words, where };
}

/**
 * 0-1: how alike two failures are. Words of the error compared as sets (Jaccard); failures thrown in different
 * places are never the same root cause.
 */
export function failureSimilarity(
  a: ReturnType<typeof failureSignature>,
  b: ReturnType<typeof failureSignature>,
) {
  if (a.where && b.where && a.where !== b.where) return 0;
  if (!a.words.size || !b.words.size) return 0;
  let shared = 0;
  for (const w of a.words) if (b.words.has(w)) shared++;
  return shared / (a.words.size + b.words.size - shared);
}

@Injectable()
export class FailureClusteringService {
  constructor(
    private readonly clusters: FailureClustersRepository,
    private readonly uow: UnitOfWork,
    private readonly notifications: NotificationsService,
  ) {}

  /** One grouping at a time per project (CI finishing while someone presses Analyze). */
  private readonly queue = new Map<string, Promise<unknown>>();

  clusterRunFailures(projectId: string, runId: string) {
    const before = this.queue.get(projectId) ?? Promise.resolve();
    const mine = before
      .catch(() => undefined)
      .then(() => this.group(projectId, runId));
    this.queue.set(projectId, mine);
    void mine
      .catch(() => undefined)
      .finally(() => {
        if (this.queue.get(projectId) === mine) this.queue.delete(projectId);
      });
    return mine;
  }

  private async group(projectId: string, runId: string) {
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
        signature: ReturnType<typeof failureSignature>;
        /** an existing cluster with another fingerprint that is close enough */
        clusterId?: string;
      }
    >();
    // clusters seen before: a failure worded a little differently still joins its root cause
    const known = (await this.clusters.signatures(projectId)).map((c) => ({
      ...c,
      signature: failureSignature(c.errorMessage, c.stackTrace),
    }));

    for (const r of failed) {
      const errorMessage = r.errorMessage?.trim() || `${r.title} (${r.status})`;
      const stackTrace = r.stackTrace?.trim() || null;
      const signature = failureSignature(errorMessage, stackTrace);
      let fp = computeFailureFingerprint(errorMessage, stackTrace);
      if (!groups.has(fp)) {
        // alike to a group of this run, or to a known cluster → the same one
        const sameRun = [...groups].find(
          ([, g]) =>
            failureSimilarity(g.signature, signature) >= SIMILAR_ENOUGH,
        );
        if (sameRun) fp = sameRun[0];
      }
      let g = groups.get(fp);
      if (!g) {
        const exact = known.find((c) => c.fingerprint === fp);
        const near = exact
          ? undefined
          : known
              .map((c) => ({
                c,
                score: failureSimilarity(c.signature, signature),
              }))
              .filter((x) => x.score >= SIMILAR_ENOUGH)
              .sort((x, y) => y.score - x.score)[0]?.c;
        g = {
          title: errorMessage.split('\n')[0].slice(0, 120) || r.title,
          errorMessage,
          stackTrace,
          resultIds: [],
          signature,
          clusterId: near?.id,
        };
        groups.set(fp, g);
      }
      g.resultIds.push(r.id);
    }

    const result = await this.uow.run(async (tx) => {
      const out = [];
      for (const [fingerprint, g] of groups) {
        const cluster = await this.clusters.upsertCluster(
          {
            projectId,
            fingerprint,
            clusterId: g.clusterId,
            title: g.title,
            errorMessage: g.errorMessage,
            stackTrace: g.stackTrace,
            resultIds: g.resultIds,
          },
          tx,
        );
        out.push(cluster);
      }
      return out;
    });
    // a failure marked resolved is failing again: whoever owns or closed it hears first
    for (const c of result.filter((x) => x.regressed))
      await this.notifications.send({
        projectId,
        ...(c.assigneeId || c.previousResolvedBy
          ? { to: [c.assigneeId, c.previousResolvedBy] }
          : { roles: ['owner', 'admin', 'member'] }),
        kind: 'fail',
        event: 'run_failed',
        title: 'A resolved failure is failing again',
        body: `FA-${c.number} ${c.title}`,
        href: `/failure-analysis?project=${projectId}&cluster=${c.id}`,
      });
    return result;
  }
}
