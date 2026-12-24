import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { FileStorage } from '../../storage/file-storage';
import { compareImages, pngSize } from '../image';
import { VisualRepository } from '../repositories/visual.repository';

/** A screenshot a test attaches as `<name>.visual.png` is checked against the approved one. */
export const VISUAL_FILE = /\.visual\.png$/i;
/**
 * Pixels that may differ before a person is asked. An absolute number: a share of the page would let a
 * missing label pass on a large screenshot. Anti-aliasing is already left out by the comparison.
 */
export const TOLERATED_PIXELS = 50;

export const visualKey = (projectId: string) =>
  `projects/${projectId}/visual/${randomUUID()}.png`;

const browserOf = (project: string | null) => {
  const name = (project ?? '').toLowerCase();
  if (name.includes('firefox')) return 'firefox' as const;
  if (name.includes('webkit') || name.includes('safari'))
    return 'webkit' as const;
  return 'chromium' as const;
};

@Injectable()
export class VisualCaptureService {
  private readonly log = new Logger(VisualCaptureService.name);

  constructor(
    private readonly repo: VisualRepository,
    private readonly storage: FileStorage,
  ) {}

  /** Never fails the CI upload: the file stays as evidence of the test either way. */
  /** How many screenshots of a CI run no longer match their approved baseline. */
  changedInRun(runId: string) {
    return this.repo.changedOfRun(runId);
  }

  async capture(
    projectId: string,
    runId: string,
    resultId: string,
    fileName: string,
    data: Buffer,
  ) {
    try {
      const project = await this.repo.browserOf(resultId);
      await this.record({
        projectId,
        name: fileName.replace(VISUAL_FILE, ''),
        browser: browserOf(project),
        mobileHint: /mobile|iphone|pixel/i.test(project ?? ''),
        data,
        source: { runId, resultId },
      });
    } catch (e) {
      this.log.warn(`${fileName} was not compared — ${String(e)}`);
    }
  }

  /** Compares a screenshot with the approved one of the same page and keeps the outcome. */
  async record(input: {
    projectId: string;
    name: string;
    browser: 'chromium' | 'firefox' | 'webkit';
    mobileHint?: boolean;
    data: Buffer;
    source: { runId: string; resultId: string } | { checkId: string };
  }) {
    const { projectId, data } = input;
    const name = input.name.trim().slice(0, 200);
    const size = pngSize(data);
    if (!name || !size) throw new Error('not a PNG of a supported size');

    // the width tells viewports apart; a page growing taller is a change, not another page
    const key = {
      projectId,
      name,
      browser: input.browser,
      viewport: String(size.width),
    };
    const device =
      size.width < 600 || input.mobileHint
        ? ('mobile' as const)
        : ('desktop' as const);

    const baseline = await this.repo.currentBaseline(key);
    const before = baseline
      ? await this.storage.get(baseline.storageKey)
      : null;
    let result: ReturnType<typeof compareImages> | null = null;
    if (before) {
      const chunks: Buffer[] = [];
      for await (const c of before.body) chunks.push(c as Buffer);
      result = compareImages(
        Buffer.concat(chunks),
        data,
        await this.repo.masks(projectId, name),
      );
    }
    const threshold =
      TOLERATED_PIXELS / (result?.area ?? size.width * size.height);
    const changed = !!result && result.ratio > threshold;

    const storageKey = visualKey(projectId);
    await this.storage.put(storageKey, data, 'image/png');
    const diffKey = changed && result?.diff ? visualKey(projectId) : null;
    if (diffKey) await this.storage.put(diffKey, result!.diff!, 'image/png');

    const old = await this.repo.deleteUnreviewed(key);
    const id = await this.repo.insert({
      ...key,
      device,
      runId: 'runId' in input.source ? input.source.runId : null,
      resultId: 'resultId' in input.source ? input.source.resultId : null,
      checkId: 'checkId' in input.source ? input.source.checkId : null,
      baselineId: before ? baseline.id : null,
      storageKey,
      diffStorageKey: diffKey,
      diffRatio: result?.ratio ?? 0,
      threshold,
      status: !result ? 'new' : changed ? 'changed' : 'passed',
    });
    if (changed) await this.repo.replaceRegions(id, result!.regions);

    const stale = old
      .flatMap((o) => [o.key, o.diffKey])
      .filter((k): k is string => !!k);
    if (stale.length) await this.storage.delete(stale).catch(() => undefined);
    return id;
  }
}
