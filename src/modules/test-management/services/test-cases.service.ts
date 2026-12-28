import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { WithMeta } from '../../../common/http/api-response';
import { type Executor, UnitOfWork } from '../../../db/database.module';
import { RealtimeService } from '../../realtime/realtime.service';
import type { Membership } from '../../workspaces/roles';
import { PlanLimitsService } from '../../workspaces/services/plan-limits.service';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service';
import type {
  BulkPatchDto,
  CreateTagDto,
  CreateTestCaseDto,
  ExportTestCasesDto,
  ImportTestCasesDto,
  ListTestCasesQuery,
  UpdateTagDto,
  UpdateTestCaseDto,
} from '../dto/test-cases.dto';
import { RevisionsRepository } from '../repositories/revisions.repository';
import { TagsRepository } from '../repositories/tags.repository';
import {
  type CaseFilters,
  type CaseGroup,
  type TestCaseFields,
  TestCasesRepository,
} from '../repositories/test-cases.repository';
import { TestManagementErrors } from '../test-management.errors';
import { SuitesService } from './suites.service';

/** Fields that make up a version in the edit history (and are compared to find what changed). */
const TRACKED = [
  'title',
  'suiteId',
  'module',
  'priority',
  'type',
  'status',
  'format',
  'preconditions',
  'body',
  'automated',
  'ownerId',
  'steps',
  'tags',
] as const;
type Snapshot = Record<(typeof TRACKED)[number], unknown>;

/** Test-case use cases. Callers are authorised by ProjectAccessGuard (viewer reads, member writes). */
@Injectable()
export class TestCasesService {
  constructor(
    private readonly cases: TestCasesRepository,
    private readonly tags: TagsRepository,
    private readonly revisions: RevisionsRepository,
    private readonly suites: SuitesService,
    private readonly access: WorkspaceAccessService,
    private readonly uow: UnitOfWork,
    private readonly realtime: RealtimeService,
    private readonly planLimits: PlanLimitsService,
  ) {}

  async list(projectId: string, q: ListTestCasesQuery) {
    const filters = await this.filters(projectId, q);
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 50;
    const { items, total } = await this.cases.list(
      projectId,
      filters,
      { by: q.sort ?? 'number', dir: q.order ?? 'asc' },
      { page, pageSize },
    );
    return new WithMeta(items, { page, pageSize, total });
  }

  /** Where the matching cases are: how many each suite holds itself (suites without any are left out). */
  async countPerSuite(projectId: string, q: ListTestCasesQuery) {
    const rows = await this.cases.countPerSuite(
      projectId,
      await this.filters(projectId, q),
    );
    return {
      total: rows.reduce((n, r) => n + r.count, 0),
      noSuite: rows.find((r) => r.suiteId === null)?.count ?? 0,
      suites: rows.flatMap((r) =>
        r.suiteId ? [{ id: r.suiteId, count: r.count }] : [],
      ),
    };
  }

  /** Matching cases counted per value of one field (MCP `count` + `group_by`). */
  async countBy(projectId: string, q: ListTestCasesQuery, by: CaseGroup) {
    return this.cases.countBy(projectId, await this.filters(projectId, q), by);
  }

  private async filters(projectId: string, q: ListTestCasesQuery) {
    const filters: CaseFilters = {
      q: q.q,
      status: q.status,
      priority: q.priority,
      type: q.type,
      lastResult: q.lastResult,
      tags: q.tags,
      automated: q.automated,
      unautomated: q.unautomated,
      ownerId: q.ownerId,
    };
    if (q.suiteId === 'none') filters.suiteIds = [null];
    else if (q.suiteId) {
      const subtree = await this.suites.subtree(projectId, q.suiteId);
      filters.suiteIds = q.direct ? [q.suiteId] : subtree;
    }
    return filters;
  }

  async get(projectId: string, caseId: string) {
    const found = await this.cases.findDetail(projectId, caseId);
    if (!found) throw TestManagementErrors.caseNotFound();
    return found;
  }

  /** By the number in the case code (KEY-12 → 12). */
  async getByNumber(projectId: string, number: number) {
    const id = await this.cases.findIdByNumber(projectId, number);
    if (!id) throw TestManagementErrors.caseNotFound();
    return this.get(projectId, id);
  }

  async create(m: Membership, projectId: string, dto: CreateTestCaseDto) {
    await this.planLimits.assertTestCaseSlots(m.workspaceId, 1);
    const id = await this.uow.run((tx) =>
      this.createOne(m, projectId, dto, null, tx),
    );
    this.realtime.emitToWorkspace(m.workspaceId, 'test_cases', projectId);
    return this.get(projectId, id);
  }

  /** For other modules that create cases as part of their own transaction (e.g. accepting AI-generated cases). */
  createInTransaction(
    m: Membership,
    projectId: string,
    dto: CreateTestCaseDto,
    tx: Executor,
  ) {
    return this.createOne(m, projectId, dto, null, tx);
  }

  /** All rows or none: one invalid suite/owner aborts the whole import. */
  async import(m: Membership, projectId: string, dto: ImportTestCasesDto) {
    await this.planLimits.assertTestCaseSlots(m.workspaceId, dto.cases.length);
    const ids = await this.uow.run(async (tx) => {
      const out: string[] = [];
      for (const row of dto.cases)
        out.push(
          await this.createOne(m, projectId, row, dto.suiteId ?? null, tx),
        );
      return out;
    });
    this.realtime.emitToWorkspace(m.workspaceId, 'test_cases', projectId);
    return { created: ids.length, ids };
  }

  async update(
    m: Membership,
    projectId: string,
    caseId: string,
    dto: UpdateTestCaseDto,
  ) {
    await this.uow.run(async (tx) => {
      const before = await this.snapshot(projectId, caseId, tx);
      if (!before) throw TestManagementErrors.caseNotFound();
      await this.assertRefs(m, projectId, dto.suiteId, dto.ownerId);

      const { steps, tags, ...fields } = dto;
      await this.cases.update([caseId], this.fields(fields), tx);
      if (steps) await this.cases.replaceSteps(caseId, this.steps(steps), tx);
      if (tags)
        await this.tags.setForCases(
          [caseId],
          await this.tags.ensure(projectId, tags, tx),
          tx,
        );
      if (steps || tags) await this.cases.touch([caseId], tx);

      const after = (await this.snapshot(projectId, caseId, tx))!;
      const changed = TRACKED.filter(
        (k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]),
      );
      if (changed.length)
        await this.revisions.append(
          [{ caseId, snapshot: after, changedFields: changed }],
          m.userId,
          tx,
        );
    });
    return this.get(projectId, caseId);
  }

  /** Same patch on many cases; ids outside the project (or deleted) are skipped, not errors. */
  async bulkUpdate(
    m: Membership,
    projectId: string,
    ids: string[],
    patch: BulkPatchDto,
  ) {
    const { addTags, removeTags, ...fields } = patch;
    const live = await this.cases.liveIds(projectId, ids);
    await this.uow.run(async (tx) => {
      await this.assertRefs(m, projectId, fields.suiteId, fields.ownerId);
      const before = new Map<string, Snapshot>();
      for (const id of live)
        before.set(id, (await this.snapshot(projectId, id, tx))!);

      await this.cases.update(live, this.fields(fields), tx);
      if (addTags?.length)
        await this.tags.addToCases(
          live,
          await this.tags.ensure(projectId, addTags, tx),
          tx,
        );
      if (removeTags?.length)
        await this.tags.removeFromCases(
          live,
          await this.tags.idsFor(projectId, removeTags, tx),
          tx,
        );
      if (addTags?.length || removeTags?.length)
        await this.cases.touch(live, tx);

      const entries: {
        caseId: string;
        snapshot: Snapshot;
        changedFields: string[];
      }[] = [];
      for (const id of live) {
        const after = (await this.snapshot(projectId, id, tx))!;
        const was = before.get(id)!;
        const changed = TRACKED.filter(
          (k) => JSON.stringify(was[k]) !== JSON.stringify(after[k]),
        );
        if (changed.length)
          entries.push({ caseId: id, snapshot: after, changedFields: changed });
      }
      await this.revisions.append(entries, m.userId, tx);
    });
    this.realtime.emitToWorkspace(m.workspaceId, 'test_cases', projectId);
    return { updated: live.length };
  }

  /** Soft delete (restorable). */
  async delete(m: Membership, projectId: string, ids: string[]) {
    const live = await this.cases.liveIds(projectId, ids);
    await this.uow.run(async (tx) => {
      await this.cases.setDeleted(live, true, tx);
      await this.revisions.append(
        await this.entries(projectId, live, ['deleted'], tx),
        m.userId,
        tx,
      );
    });
    this.realtime.emitToWorkspace(m.workspaceId, 'test_cases', projectId);
    return { deleted: live.length };
  }

  /** Soft delete all live test cases that are not in any suite. */
  async deleteUnsuited(m: Membership, projectId: string) {
    const ids = await this.cases.unsuitedIds(projectId);
    if (!ids.length) return { deleted: 0 };
    return this.delete(m, projectId, ids);
  }

  async deleteOne(m: Membership, projectId: string, caseId: string) {
    const { deleted } = await this.delete(m, projectId, [caseId]);
    if (!deleted) throw TestManagementErrors.caseNotFound();
  }

  /** Undo a delete. */
  async restore(m: Membership, projectId: string, caseId: string) {
    const row = await this.cases.findRow(projectId, caseId);
    if (!row) throw TestManagementErrors.caseNotFound();
    if (row.deletedAt)
      await this.uow.run(async (tx) => {
        await this.cases.setDeleted([caseId], false, tx);
        await this.revisions.append(
          await this.entries(projectId, [caseId], ['restored'], tx),
          m.userId,
          tx,
        );
      });
    this.realtime.emitToWorkspace(m.workspaceId, 'test_cases', projectId);
    return this.get(projectId, caseId);
  }

  /** Paginated list of soft-deleted (archived) test cases. */
  async listArchived(projectId: string, q: ListTestCasesQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 50;
    const { items, total } = await this.cases.listArchived(projectId, q.q, {
      page,
      pageSize,
    });
    return new WithMeta(items, { page, pageSize, total });
  }

  /** Restore many archived test cases at once. */
  async bulkRestore(m: Membership, projectId: string, ids: string[]) {
    const archived = await this.cases.archivedIds(projectId, ids);
    if (!archived.length) return { restored: 0 };
    await this.uow.run(async (tx) => {
      await this.cases.setDeleted(archived, false, tx);
      await this.revisions.append(
        await this.entries(projectId, archived, ['restored'], tx),
        m.userId,
        tx,
      );
    });
    this.realtime.emitToWorkspace(m.workspaceId, 'test_cases', projectId);
    return { restored: archived.length };
  }

  /** Permanently delete all archived (soft-deleted) test cases in the project. */
  async emptyArchive(m: Membership, projectId: string) {
    const deleted = await this.cases.emptyArchive(projectId);
    this.realtime.emitToWorkspace(m.workspaceId, 'test_cases', projectId);
    return { deleted };
  }

  /** Permanently delete a single archived (soft-deleted) test case. */
  async permanentDelete(m: Membership, projectId: string, caseId: string) {
    const deleted = await this.cases.permanentDeleteArchived(projectId, caseId);
    if (!deleted) throw TestManagementErrors.caseNotFound();
    this.realtime.emitToWorkspace(m.workspaceId, 'test_cases', projectId);
    return { deleted: true };
  }

  async history(projectId: string, caseId: string) {
    const row = await this.cases.findRow(projectId, caseId);
    if (!row) throw TestManagementErrors.caseNotFound();
    return this.revisions.list(caseId);
  }

  async restoreRevision(
    m: Membership,
    projectId: string,
    caseId: string,
    version: number,
  ) {
    const row = await this.cases.findRow(projectId, caseId);
    if (!row) throw TestManagementErrors.caseNotFound();
    const list = await this.revisions.list(caseId);
    const target = list.find((rev) => rev.version === version);
    if (!target) throw TestManagementErrors.caseNotFound();

    const snap = target.snapshot as {
      title?: string;
      preconditions?: string;
      priority?: string;
      type?: string;
      steps?: Array<{
        action: string;
        data?: string | null;
        expected?: string;
      }>;
      tags?: string[];
    };

    return this.update(m, projectId, caseId, {
      title: snap.title ?? row.title,
      preconditions: snap.preconditions ?? row.preconditions,
      priority:
        (snap.priority as UpdateTestCaseDto['priority']) ?? row.priority,
      type: (snap.type as UpdateTestCaseDto['type']) ?? row.type,
      steps: Array.isArray(snap.steps)
        ? snap.steps.map((s) => ({
            action: s.action,
            data: s.data ?? null,
            expected: s.expected ?? '',
          }))
        : undefined,
      tags: Array.isArray(snap.tags) ? snap.tags : undefined,
    });
  }

  tagList(projectId: string) {
    return this.tags.list(projectId);
  }

  async createTag(projectId: string, dto: CreateTagDto) {
    const tag = await this.tags.create(projectId, {
      name: dto.name,
      color: dto.color ?? null,
      enabled: dto.enabled ?? true,
    });
    if (!tag) throw TestManagementErrors.tagDuplicate();
    return tag;
  }

  async updateTag(projectId: string, tagId: string, dto: UpdateTagDto) {
    try {
      const tag = await this.tags.update(projectId, tagId, {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.color !== undefined ? { color: dto.color } : {}),
        ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
      });
      if (!tag) throw TestManagementErrors.tagNotFound();
      return tag;
    } catch (e: unknown) {
      if ((e as { code?: string })?.code === '23505') {
        throw TestManagementErrors.tagDuplicate();
      }
      throw e;
    }
  }

  async deleteTag(projectId: string, tagId: string) {
    const ok = await this.tags.remove(projectId, tagId);
    if (!ok) throw TestManagementErrors.tagNotFound();
  }

  stats(projectId: string) {
    return this.cases.stats(projectId);
  }

  /* ---------- helpers ---------- */

  private async createOne(
    m: Membership,
    projectId: string,
    dto: CreateTestCaseDto,
    defaultSuite: string | null,
    tx: Executor,
  ) {
    const suiteId = dto.suiteId !== undefined ? dto.suiteId : defaultSuite;
    const ownerId = dto.ownerId !== undefined ? dto.ownerId : m.userId;
    await this.assertRefs(m, projectId, suiteId, ownerId, tx);
    const { steps, tags, ...fields } = dto;
    const created = await this.cases.create(
      projectId,
      { ...this.fields(fields), title: dto.title, suiteId, ownerId },
      m.userId,
      tx,
    );
    if (steps?.length)
      await this.cases.replaceSteps(created.id, this.steps(steps), tx);
    if (tags?.length)
      await this.tags.setForCases(
        [created.id],
        await this.tags.ensure(projectId, tags, tx),
        tx,
      );
    await this.revisions.append(
      await this.entries(projectId, [created.id], ['created'], tx),
      m.userId,
      tx,
    );
    return created.id;
  }

  /** Suite must be in the project; owner must be a workspace member. */
  private async assertRefs(
    m: Membership,
    projectId: string,
    suiteId: string | null | undefined,
    ownerId: string | null | undefined,
    tx?: Executor,
  ) {
    if (suiteId) await this.suites.require(projectId, suiteId, tx);
    if (ownerId && ownerId !== m.userId) {
      try {
        await this.access.require(m.workspaceId, ownerId);
      } catch {
        throw TestManagementErrors.ownerNotMember();
      }
    }
  }

  private fields(
    dto: Omit<UpdateTestCaseDto, 'steps' | 'tags'>,
  ): Partial<TestCaseFields> {
    return {
      title: dto.title,
      suiteId: dto.suiteId,
      module: dto.module === '' ? null : dto.module,
      priority: dto.priority,
      type: dto.type,
      status: dto.status,
      format: dto.format,
      preconditions: dto.preconditions,
      body: dto.body,
      automated: dto.automated,
      ownerId: dto.ownerId,
    };
  }

  private steps(steps: NonNullable<CreateTestCaseDto['steps']>) {
    return steps.map((s) => ({
      action: s.action,
      data: s.data || null,
      expected: s.expected ?? '',
    }));
  }

  private async snapshot(
    projectId: string,
    caseId: string,
    tx: Executor,
  ): Promise<Snapshot | undefined> {
    const d = await this.cases.findDetail(projectId, caseId, {}, tx);
    return d && this.snapshotOf(d);
  }

  /** History entries with the current state of each case (deleted ones included). */
  private async entries(
    projectId: string,
    ids: string[],
    changedFields: string[],
    tx: Executor,
  ) {
    const out: {
      caseId: string;
      snapshot: Snapshot;
      changedFields: string[];
    }[] = [];
    for (const id of ids) {
      const d = await this.cases.findDetail(
        projectId,
        id,
        { withDeleted: true },
        tx,
      );
      if (d)
        out.push({ caseId: id, snapshot: this.snapshotOf(d), changedFields });
    }
    return out;
  }

  private snapshotOf(
    d: NonNullable<Awaited<ReturnType<TestCasesRepository['findDetail']>>>,
  ): Snapshot {
    return {
      title: d.title,
      suiteId: d.suite?.id ?? null,
      module: d.module,
      priority: d.priority,
      type: d.type,
      status: d.status,
      format: d.format,
      preconditions: d.preconditions,
      body: d.body,
      automated: d.automated,
      ownerId: d.owner?.id ?? null,
      steps: d.steps,
      tags: d.tags,
    };
  }

  async exportCases(projectId: string, dto: ExportTestCasesDto) {
    const all: Awaited<ReturnType<TestCasesRepository['list']>>['items'] = [];
    for (let page = 1; page <= 25; page++) {
      const res = await this.cases.list(
        projectId,
        {},
        { by: 'number', dir: 'asc' },
        { page, pageSize: 200 },
      );
      all.push(...res.items);
      if (page * 200 >= res.total) break;
    }
    const idSet = dto.ids?.length ? new Set(dto.ids) : null;
    const rows = idSet ? all.filter((r) => idSet.has(r.id)) : all;
    const { metaByCase, stepsByCase } = await this.cases.listDetailsForExport(
      rows.map((r) => r.id),
    );

    const key = (dto.projectKey ?? 'veriqa')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    const fmt = dto.format ?? 'xlsx';

    const enriched = rows.map((r) => {
      const meta = metaByCase.get(r.id);
      const steps = stepsByCase.get(r.id) ?? [];
      const stepsText = steps.length
        ? steps
            .map((s) => (s.data ? `${s.action} [${s.data}]` : s.action))
            .join('\n')
        : (meta?.body ?? '');
      const expectedText = steps
        .map((s) => s.expected)
        .filter((e) => e.trim() !== '')
        .join('\n');
      return {
        ...r,
        preconditions: meta?.preconditions ?? '',
        steps,
        stepsText,
        expectedText,
      };
    });

    if (fmt === 'csv') {
      const header = [
        'ID',
        'Title',
        'Suite',
        'Module',
        'Priority',
        'Type',
        'Status',
        'Last result',
        'Preconditions',
        'Steps',
        'Expected',
        'Automated',
        'Owner',
        'Tags',
        'Updated',
      ];
      const body = enriched.map((r) => [
        r.code,
        r.title,
        r.suite?.name ?? '',
        r.module,
        r.priority,
        r.type,
        r.status,
        r.lastResult ?? 'not_run',
        r.preconditions,
        r.stepsText,
        r.expectedText,
        r.automated ? 'Yes' : 'No',
        r.owner?.name ?? '',
        r.tags.join(', '),
        r.updatedAt,
      ]);
      const csv = [header, ...body]
        .map((r) =>
          r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','),
        )
        .join('\n');
      return {
        buffer: Buffer.from('\uFEFF' + csv, 'utf8'),
        contentType: 'text/csv;charset=utf-8',
        fileName: `veriqa-${key}-test-cases-${rows.length}.csv`,
      };
    }

    if (fmt === 'md') {
      const bySuite = new Map<string, typeof enriched>();
      for (const r of enriched) {
        const suiteKey = r.suite?.name || 'General';
        const list = bySuite.get(suiteKey) ?? [];
        list.push(r);
        bySuite.set(suiteKey, list);
      }
      const lines: string[] = [
        `# ${(dto.projectKey ?? 'Veriqa').toUpperCase()} — Test Cases`,
        '',
      ];
      for (const [suite, list] of bySuite.entries()) {
        lines.push(`## ${suite}`, '');
        for (const r of list) {
          lines.push(`### [${r.code}] ${r.title}`);
          lines.push(`- **Priority:** ${r.priority}`);
          lines.push(`- **Type:** ${r.type}`);
          lines.push(`- **Status:** ${r.status}`);
          if (r.module) lines.push(`- **Module:** ${r.module}`);
          if (r.tags.length) lines.push(`- **Tags:** ${r.tags.join(', ')}`);
          lines.push(`- **Automated:** ${r.automated ? 'Yes' : 'No'}`);
          if (r.preconditions) {
            lines.push(
              `- **Preconditions:** ${r.preconditions.replace(/\n/g, ' ')}`,
            );
          }
          if (r.steps.length) {
            lines.push('', '#### Steps');
            r.steps.forEach((s, idx) => {
              const action = s.data ? `${s.action} [${s.data}]` : s.action;
              lines.push(`${idx + 1}. ${action}`);
            });
            const expLines = r.steps
              .map((s, idx) => (s.expected ? `${idx + 1}. ${s.expected}` : ''))
              .filter(Boolean);
            if (expLines.length) {
              lines.push('', '#### Expected Result', ...expLines);
            }
          } else if (r.stepsText) {
            lines.push('', r.stepsText);
          }
          lines.push('');
        }
      }
      return {
        buffer: Buffer.from(lines.join('\n'), 'utf8'),
        contentType: 'text/markdown;charset=utf-8',
        fileName: `veriqa-${key}-test-cases-${rows.length}.md`,
      };
    }

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Test Cases');
    ws.columns = [
      { header: 'ID', key: 'code', width: 14 },
      { header: 'Title', key: 'title', width: 44 },
      { header: 'Suite', key: 'suite', width: 22 },
      { header: 'Module', key: 'module', width: 18 },
      { header: 'Priority', key: 'priority', width: 12 },
      { header: 'Type', key: 'type', width: 14 },
      { header: 'Status', key: 'status', width: 12 },
      { header: 'Last Result', key: 'lastResult', width: 14 },
      { header: 'Preconditions', key: 'preconditions', width: 32 },
      { header: 'Steps', key: 'steps', width: 44 },
      { header: 'Expected Result', key: 'expected', width: 40 },
      { header: 'Automated', key: 'automated', width: 12 },
      { header: 'Owner', key: 'owner', width: 20 },
      { header: 'Tags', key: 'tags', width: 24 },
      { header: 'Updated', key: 'updatedAt', width: 22 },
    ];
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];

    for (const r of enriched) {
      const row = ws.addRow({
        code: r.code,
        title: r.title,
        suite: r.suite?.name ?? '',
        module: r.module,
        priority: r.priority,
        type: r.type,
        status: r.status,
        lastResult: r.lastResult ?? 'not_run',
        preconditions: r.preconditions,
        steps:
          r.steps
            .map(
              (s, i) =>
                `${i + 1}. ${s.data ? `${s.action} [${s.data}]` : s.action}`,
            )
            .join('\n') || r.stepsText,
        expected: r.steps
          .map((s, i) => (s.expected ? `${i + 1}. ${s.expected}` : ''))
          .filter(Boolean)
          .join('\n'),
        automated: r.automated ? 'Yes' : 'No',
        owner: r.owner?.name ?? '',
        tags: r.tags.join(', '),
        updatedAt: r.updatedAt,
      });
      row.alignment = { vertical: 'top', wrapText: true };
    }

    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    return {
      buffer,
      contentType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileName: `veriqa-${key}-test-cases-${rows.length}.xlsx`,
    };
  }
}
