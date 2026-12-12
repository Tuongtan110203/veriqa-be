import { Injectable } from '@nestjs/common';
import { buffer } from 'node:stream/consumers';
import { WithMeta } from '../../../common/http/api-response';
import { UnitOfWork } from '../../../db/database.module';
import { FileStorage } from '../../storage/file-storage';
import type { Membership } from '../../workspaces/roles';
import type { CreateMaskDto, ListSnapshotsQuery } from '../dto/visual.dto';
import { compareImages } from '../image';
import { VisualRepository } from '../repositories/visual.repository';
import { VisualErrors } from '../visual.errors';
import { TOLERATED_PIXELS, visualKey } from './visual-capture.service';

export type ImageKind = 'current' | 'baseline' | 'diff';

/** Reviewing screenshots. Callers are authorised by ProjectAccessGuard (viewer reads, member writes). */
@Injectable()
export class VisualService {
  constructor(
    private readonly repo: VisualRepository,
    private readonly storage: FileStorage,
    private readonly uow: UnitOfWork,
  ) {}

  async list(projectId: string, q: ListSnapshotsQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 30;
    const { items, total, pending } = await this.repo.list(
      projectId,
      q.filter ?? 'review',
      { page, pageSize },
    );
    return new WithMeta(items, { page, pageSize, total, pending });
  }

  async get(projectId: string, id: string) {
    const { storageKey, diffStorageKey, baselineKey, ...row } =
      await this.require(projectId, id);
    void storageKey;
    void diffStorageKey;
    void baselineKey;
    const [regions, masks] = await Promise.all([
      this.repo.regions(id),
      this.repo.masks(projectId, row.name),
    ]);
    return {
      ...row,
      regions: regions.map((r) => ({
        code: r.code,
        x: r.x,
        y: r.y,
        w: r.w,
        h: r.h,
        pixels: r.pixels,
        kind: r.kind,
        title: r.title,
        reasoning: r.reasoning,
        confidence: r.confidence,
      })),
      masks,
    };
  }

  async image(projectId: string, id: string, which: ImageKind) {
    const row = await this.require(projectId, id);
    const key =
      which === 'current'
        ? row.storageKey
        : which === 'diff'
          ? row.diffStorageKey
          : row.baselineKey;
    const obj = key ? await this.storage.get(key) : null;
    if (!obj) throw VisualErrors.imageNotFound();
    return obj;
  }

  /** The screenshot is right: later runs are compared with it. */
  async approve(m: Membership, projectId: string, id: string) {
    const row = await this.require(projectId, id);
    if (row.status === 'passed') throw VisualErrors.nothingToReview();
    if (row.status !== 'approved')
      await this.uow.run(async (tx) => {
        await this.repo.setBaseline(
          {
            projectId,
            name: row.name,
            browser: row.browser,
            viewport: row.viewport,
            device: row.device,
            storageKey: row.storageKey,
          },
          m.userId,
          tx,
        );
        await this.repo.update(
          id,
          {
            status: 'approved',
            reviewedBy: m.userId,
            reviewedAt: new Date().toISOString(),
          },
          tx,
        );
      });
    return this.get(projectId, id);
  }

  /** The screenshot shows a defect: the baseline stays. */
  async reject(m: Membership, projectId: string, id: string) {
    const row = await this.require(projectId, id);
    if (row.status === 'passed' || row.status === 'approved')
      throw VisualErrors.nothingToReview();
    await this.repo.update(id, {
      status: 'rejected',
      reviewedBy: m.userId,
      reviewedAt: new Date().toISOString(),
    });
    return this.get(projectId, id);
  }

  /** Ignores an area of this page from now on, and compares this screenshot again. */
  async addMask(
    m: Membership,
    projectId: string,
    id: string,
    dto: CreateMaskDto,
  ) {
    const row = await this.require(projectId, id);
    await this.repo.addMask({
      projectId,
      name: row.name,
      x: dto.x,
      y: dto.y,
      w: dto.w,
      h: dto.h,
      reason: dto.reason ?? null,
      createdBy: m.userId,
    });
    await this.recompare(projectId, id);
    return this.get(projectId, id);
  }

  async deleteMask(projectId: string, id: string, maskId: string) {
    const row = await this.require(projectId, id);
    if (!(await this.repo.deleteMask(projectId, row.name, maskId)))
      throw VisualErrors.maskNotFound();
    await this.recompare(projectId, id);
    return this.get(projectId, id);
  }

  async require(projectId: string, id: string) {
    const row = await this.repo.find(projectId, id);
    if (!row) throw VisualErrors.snapshotNotFound();
    return row;
  }

  /** Reviewed screenshots keep the decision a person made. */
  private async recompare(projectId: string, id: string) {
    const row = await this.require(projectId, id);
    if (!row.baselineKey || !['changed', 'passed'].includes(row.status)) return;
    const [before, after] = await Promise.all([
      this.storage.get(row.baselineKey),
      this.storage.get(row.storageKey),
    ]);
    if (!before || !after) return;
    const result = compareImages(
      await buffer(before.body),
      await buffer(after.body),
      await this.repo.masks(projectId, row.name),
    );
    const changed = result.ratio > TOLERATED_PIXELS / result.area;
    const diffKey = changed && result.diff ? visualKey(projectId) : null;
    if (diffKey) await this.storage.put(diffKey, result.diff!, 'image/png');
    await this.repo.update(id, {
      diffRatio: result.ratio,
      diffStorageKey: diffKey,
      status: changed ? 'changed' : 'passed',
      verdict: null,
    });
    await this.repo.replaceRegions(id, changed ? result.regions : []);
    if (row.diffStorageKey)
      await this.storage.delete([row.diffStorageKey]).catch(() => undefined);
  }
}
