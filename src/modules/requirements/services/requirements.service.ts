import { Injectable, Logger } from '@nestjs/common';
import { AppException } from '../../../common/app.exception';
import { UnitOfWork } from '../../../db/database.module';
import { LlmError } from '../../ai/llm-client';
import { AiJobsService } from '../../ai/services/ai-jobs.service';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { TestCasesService } from '../../test-management/services/test-cases.service';
import type { Membership } from '../../workspaces/roles';
import { PlanLimitsService } from '../../workspaces/services/plan-limits.service';
import type {
  AddCriteriaDto,
  LinkTestCaseDto,
  UpdateRequirementDto,
  UploadRequirementDto,
} from '../dto/requirements.dto';
import {
  ANALYSIS_SCHEMA,
  ANALYSIS_SYSTEM,
  AnalysisResult,
  analysisPrompt,
  SYNC_DIFF_SCHEMA,
  SYNC_DIFF_SYSTEM,
  SyncDiffResult,
  syncDiffPrompt,
} from '../prompts';
import type {
  ApplyNotionSyncDto,
  ImportNotionDto,
  PreviewNotionSyncDto,
  SyncNotionDto,
} from '../dto/notion.dto';
import { NotionClient, normalizeNotionId } from '../notion-client';
import { computeLineDiff } from '../notion-diff';
import { RequirementsRepository } from '../repositories/requirements.repository';
import { RequirementErrors } from '../requirements.errors';
import { DocumentTextService } from './document-text.service';
import { NotionConnectionService } from './notion-connection.service';

export type UploadedFile = {
  originalname: string;
  size: number;
  buffer: Buffer;
};

/** File name without extension — the placeholder title until the AI suggests one. */
const titleFromFile = (name: string) =>
  name
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim()
    .slice(0, 200) || name;

@Injectable()
export class RequirementsService {
  private readonly log = new Logger(RequirementsService.name);

  constructor(
    private readonly requirements: RequirementsRepository,
    private readonly documents: DocumentTextService,
    private readonly ai: AiJobsService,
    private readonly cases: TestCasesService,
    private readonly uow: UnitOfWork,
    private readonly notion: NotionClient,
    private readonly notionConnection: NotionConnectionService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
    private readonly planLimits: PlanLimitsService,
  ) {}

  list(projectId: string) {
    return this.requirements.list(projectId);
  }

  async get(projectId: string, id: string) {
    const req = await this.require(projectId, id);
    const [criteria, linkedCases, raw] = await Promise.all([
      this.requirements.criteria(id),
      this.requirements.linkedCases(id),
      this.requirements.findRaw(id),
    ]);
    return {
      ...req,
      criteria: criteria.map((c) => ({
        ...c,
        covered: c.testCaseIds.length > 0,
      })),
      linkedCases,
      /** Extracted document text (Source tab). Not in the list. */
      contentText: raw?.contentText ?? null,
    };
  }

  async upload(
    m: Membership,
    projectId: string,
    file: UploadedFile | undefined,
    dto: UploadRequirementDto,
  ) {
    if (!file) throw RequirementErrors.fileRequired();
    await this.planLimits.assertStorageSlot(m.workspaceId, file.size);
    // multer decodes multipart file names as latin1; browsers send UTF-8 (Vietnamese names).
    const fileName = Buffer.from(file.originalname, 'latin1')
      .toString('utf8')
      .slice(0, 255);
    const { format, text } = await this.documents.extract(
      fileName,
      file.buffer,
    );
    const { id } = await this.uow.run((tx) =>
      this.requirements.create(
        projectId,
        {
          title: dto.title ?? titleFromFile(fileName),
          format,
          fileName,
          fileSizeBytes: file.size,
          contentText: text,
          uploadedBy: m.userId,
        },
        tx,
      ),
    );

    if (dto.autoAnalyze !== false) {
      try {
        await this.startAnalysis(m, projectId, id, !dto.title);
      } catch (e) {
        // The upload itself worked; keep it and tell the user why analysis didn't start.
        if (!(e instanceof AppException)) throw e;
        await this.requirements.update(id, { error: e.message });
      }
    }
    const req = await this.get(projectId, id);
    await this.notifications.send({
      projectId,
      except: m.userId,
      event: 'workspace',
      kind: 'info',
      title: 'A requirement document was uploaded',
      body: `${req.title} (${fileName})`,
      href: '/requirements',
    });
    this.realtime.emitToWorkspace(m.workspaceId, 'requirements', projectId);
    return req;
  }

  async importFromNotion(
    m: Membership,
    projectId: string,
    dto: ImportNotionDto,
  ) {
    const token = await this.notionConnection.resolveToken(m.workspaceId);
    const normalizedIds = dto.pageIds.map((raw) => {
      const id = normalizeNotionId(raw);
      if (!id) throw RequirementErrors.notionPageNotFound();
      return id;
    });
    const uniqueIds = Array.from(new Set(normalizedIds));

    const existing = await this.requirements.findByNotionPageIds(
      projectId,
      uniqueIds,
    );
    if (existing.length > 0) {
      throw RequirementErrors.notionPageAlreadyImported(existing[0].code);
    }

    const pages = await Promise.all(
      uniqueIds.map((pageId) => this.notion.getPageWithMarkdown(token, pageId)),
    );
    for (const p of pages) {
      if (p.markdown.trim().length < 20) {
        throw RequirementErrors.notionEmptyPage();
      }
    }

    // Re-check canonical page IDs returned by Notion (in case URL/alias resolved to same ID)
    const canonicalIds = pages.map((p) => p.id);
    const existingCanonical = await this.requirements.findByNotionPageIds(
      projectId,
      canonicalIds,
    );
    if (existingCanonical.length > 0) {
      throw RequirementErrors.notionPageAlreadyImported(
        existingCanonical[0].code,
      );
    }

    const syncedAt = new Date().toISOString();
    const createdIds = await this.uow.run(async (tx) => {
      const ids: string[] = [];
      for (const page of pages) {
        const { id } = await this.requirements.create(
          projectId,
          {
            title: page.title.slice(0, 200) || 'Untitled Notion page',
            source: 'notion',
            format: 'notion',
            fileName: null,
            fileSizeBytes: Buffer.byteLength(page.markdown, 'utf8'),
            contentText: page.markdown,
            uploadedBy: m.userId,
            notionPageId: page.id,
            notionUrl: page.url,
            notionPath: page.path,
            lastSyncedAt: syncedAt,
            sourceChangedAt: page.lastEditedTime,
          },
          tx,
        );
        ids.push(id);
      }
      return ids;
    });

    if (dto.autoAnalyze !== false) {
      for (const id of createdIds) {
        try {
          await this.startAnalysis(m, projectId, id, false);
        } catch (e) {
          if (!(e instanceof AppException)) throw e;
          await this.requirements.update(id, { error: e.message });
        }
      }
    }

    const items = await Promise.all(
      createdIds.map((id) => this.get(projectId, id)),
    );
    await this.notifications.send({
      projectId,
      except: m.userId,
      event: 'workspace',
      kind: 'info',
      title: 'Requirements were imported from Notion',
      body: `${items.length} page(s): ${items
        .map((r) => r.title)
        .slice(0, 3)
        .join(', ')}${items.length > 3 ? '…' : ''}`,
      href: '/requirements',
    });
    this.realtime.emitToWorkspace(m.workspaceId, 'requirements', projectId);
    return items;
  }

  async syncFromNotion(
    m: Membership,
    projectId: string,
    id: string,
    dto: SyncNotionDto,
  ) {
    await this.require(projectId, id);
    const raw = await this.requirements.findRaw(id);
    if (!raw || raw.source !== 'notion' || !raw.notionPageId) {
      throw RequirementErrors.notFromNotion();
    }

    const token = await this.notionConnection.resolveToken(m.workspaceId);
    const page = await this.notion.getPageWithMarkdown(token, raw.notionPageId);
    if (page.markdown.trim().length < 20) {
      throw RequirementErrors.notionEmptyPage();
    }

    await this.requirements.update(id, {
      title: page.title.slice(0, 200) || raw.title,
      notionUrl: page.url,
      notionPath: page.path,
      contentText: page.markdown,
      lastSyncedAt: new Date().toISOString(),
      sourceChangedAt: page.lastEditedTime,
    });

    if (dto.reanalyze && raw.status !== 'analyzing') {
      try {
        await this.startAnalysis(m, projectId, id, false);
      } catch (e) {
        if (!(e instanceof AppException)) throw e;
        await this.requirements.update(id, { error: e.message });
      }
    }

    return this.get(projectId, id);
  }

  async previewSyncFromNotion(
    m: Membership,
    projectId: string,
    id: string,
    dto: PreviewNotionSyncDto,
  ) {
    await this.require(projectId, id);
    const raw = await this.requirements.findRaw(id);
    if (!raw || raw.source !== 'notion' || !raw.notionPageId) {
      throw RequirementErrors.notFromNotion();
    }

    const token = await this.notionConnection.resolveToken(m.workspaceId);
    const page = await this.notion.getPageWithMarkdown(token, raw.notionPageId);
    if (page.markdown.trim().length < 20) {
      throw RequirementErrors.notionEmptyPage();
    }

    const oldContentText = raw.contentText ?? '';
    const newContentText = page.markdown;
    const newTitle = page.title.slice(0, 200) || raw.title;
    const titleChanged = raw.title.trim() !== newTitle.trim();
    const diff = computeLineDiff(oldContentText, newContentText);
    const hasChanges = diff.hasChanges || titleChanged;

    let suggestedCriteria: string[] = [];
    let updatedSummary: string | null = null;
    let newRisks: string[] = [];
    let aiError: string | null = null;

    if (hasChanges && dto.suggestWithAi !== false) {
      const existingCriteria = await this.requirements.criteria(id);
      const addedLines = diff.lines
        .filter((l) => l.kind === 'add')
        .map((l) => l.text);
      const removedLines = diff.lines
        .filter((l) => l.kind === 'remove')
        .map((l) => l.text);

      try {
        const { job, target } = await this.ai.begin({
          workspaceId: m.workspaceId,
          projectId,
          userId: m.userId,
          kind: 'requirement_analysis',
          tier: 'default',
          input: { requirementId: id, mode: 'notion_sync_diff' },
        });
        const aiResult = await this.ai.execute(job.id, target, (call) =>
          call(
            {
              system: SYNC_DIFF_SYSTEM,
              user: syncDiffPrompt({
                title: newTitle,
                existingCriteria,
                addedLines,
                removedLines,
                updatedText: newContentText,
              }),
              schema: SYNC_DIFF_SCHEMA,
              effort: 'medium',
              maxTokens: 8_000,
            },
            SyncDiffResult,
          ),
        );
        const existingSet = new Set(
          existingCriteria.map((c) => c.text.trim().toLowerCase()),
        );
        suggestedCriteria = aiResult.suggestedCriteria.filter(
          (c) => !existingSet.has(c.trim().toLowerCase()),
        );
        updatedSummary = aiResult.updatedSummary;
        const existingRisks = new Set(
          (raw.risks ?? []).map((r) => r.trim().toLowerCase()),
        );
        newRisks = aiResult.newRisks.filter(
          (r) => !existingRisks.has(r.trim().toLowerCase()),
        );
      } catch (e) {
        aiError =
          e instanceof AppException || e instanceof LlmError
            ? e.message
            : 'Could not generate AI suggestions for this diff.';
      }
    }

    return {
      hasChanges,
      titleChanged,
      oldTitle: raw.title,
      newTitle,
      notionUrl: page.url,
      notionPath: page.path,
      sourceChangedAt: page.lastEditedTime,
      oldContentText,
      newContentText,
      diff,
      suggestedCriteria,
      updatedSummary,
      newRisks,
      aiError,
    };
  }

  async applySyncFromNotion(
    projectId: string,
    id: string,
    dto: ApplyNotionSyncDto,
  ) {
    await this.require(projectId, id);
    const raw = await this.requirements.findRaw(id);
    if (!raw || raw.source !== 'notion' || !raw.notionPageId) {
      throw RequirementErrors.notFromNotion();
    }

    await this.uow.run(async (tx) => {
      const mergedRisks = dto.addRisks?.length
        ? Array.from(new Set([...(raw.risks ?? []), ...dto.addRisks])).slice(
            0,
            12,
          )
        : undefined;

      await this.requirements.update(
        id,
        {
          title: dto.title.slice(0, 200),
          contentText: dto.contentText,
          fileSizeBytes: Buffer.byteLength(dto.contentText, 'utf8'),
          notionUrl: dto.notionUrl,
          notionPath: dto.notionPath,
          lastSyncedAt: new Date().toISOString(),
          sourceChangedAt: dto.sourceChangedAt,
          ...(dto.summary ? { summary: dto.summary } : {}),
          ...(mergedRisks ? { risks: mergedRisks } : {}),
        },
        tx,
      );

      if (dto.approvedCriteria?.length) {
        await this.requirements.appendCriteria(id, dto.approvedCriteria, tx);
      }
    });

    return this.get(projectId, id);
  }

  async addCriteria(projectId: string, id: string, dto: AddCriteriaDto) {
    await this.require(projectId, id);
    await this.uow.run((tx) =>
      this.requirements.appendCriteria(id, dto.texts, tx),
    );
    return this.get(projectId, id);
  }

  async analyze(m: Membership, projectId: string, id: string) {
    const req = await this.require(projectId, id);
    if (req.status === 'analyzing') throw RequirementErrors.analysisRunning();
    // Still the file-name placeholder → let the AI title replace it; a title the user typed is kept.
    const placeholder =
      !!req.fileName && req.title === titleFromFile(req.fileName);
    await this.startAnalysis(m, projectId, id, placeholder);
    return this.get(projectId, id);
  }

  async update(projectId: string, id: string, dto: UpdateRequirementDto) {
    await this.require(projectId, id);
    await this.requirements.update(id, {
      ...(dto.title !== undefined ? { title: dto.title } : {}),
      ...(dto.module !== undefined ? { module: dto.module || null } : {}),
    });
    return this.get(projectId, id);
  }

  async remove(m: Membership, projectId: string, id: string) {
    const req = await this.require(projectId, id);
    await this.requirements.remove(id);
    await this.notifications.send({
      projectId,
      except: m.userId,
      event: 'workspace',
      kind: 'info',
      title: 'A requirement document was deleted',
      body: `${req.code} · ${req.title}`,
      href: '/requirements',
    });
    this.realtime.emitToWorkspace(m.workspaceId, 'requirements', projectId);
  }

  /* ---------- traceability ---------- */

  async link(
    projectId: string,
    id: string,
    caseId: string,
    dto: LinkTestCaseDto,
  ) {
    await this.require(projectId, id);
    await this.cases.get(projectId, caseId); // 404 TEST_CASE_NOT_FOUND unless a live case of this project
    const codes = dto.criteria ?? [];
    const found = await this.requirements.criteriaByCodes(id, codes);
    const missing = codes.filter((c) => !found.some((f) => f.code === c));
    if (missing.length) throw RequirementErrors.criterionNotFound(missing);
    await this.uow.run((tx) =>
      this.requirements.link(
        id,
        caseId,
        found.map((f) => f.id),
        tx,
      ),
    );
    return this.get(projectId, id);
  }

  async unlink(projectId: string, id: string, caseId: string) {
    await this.require(projectId, id);
    if (!(await this.requirements.unlink(id, caseId)))
      throw RequirementErrors.caseNotFound();
    return this.get(projectId, id);
  }

  async require(projectId: string, id: string) {
    const req = await this.requirements.find(projectId, id);
    if (!req) throw RequirementErrors.notFound();
    return req;
  }

  /* ---------- analysis ---------- */

  /**
   * Checks AI credentials + budget and records the job synchronously (errors reach the caller),
   * then runs the model in the background; the requirement moves analyzing → analyzed | failed.
   */
  private async startAnalysis(
    m: Membership,
    projectId: string,
    id: string,
    takeAiTitle: boolean,
  ) {
    const raw = await this.requirements.findRaw(id);
    if (!raw?.contentText) throw RequirementErrors.emptyDocument();
    const { job, target } = await this.ai.begin({
      workspaceId: m.workspaceId,
      projectId,
      userId: m.userId,
      kind: 'requirement_analysis',
      tier: 'default',
      input: { requirementId: id },
    });
    if (!(await this.requirements.startAnalysis(id)))
      throw RequirementErrors.analysisRunning();

    void this.ai
      .execute(
        job.id,
        target,
        (call) =>
          call(
            {
              system: ANALYSIS_SYSTEM,
              user: analysisPrompt({
                fileName: raw.fileName ?? raw.title,
                text: raw.contentText!,
              }),
              schema: ANALYSIS_SCHEMA,
              effort: 'medium',
              maxTokens: 16_000,
            },
            AnalysisResult,
          ),
        (result) =>
          this.uow.run(async (tx) => {
            // Deleted while the model was working: nothing to store (the call was still billed).
            if (!(await this.requirements.findRaw(id, tx))) return;
            await this.requirements.update(
              id,
              {
                status: 'analyzed',
                progress: 100,
                error: null,
                summary: result.summary,
                risks: result.risks,
                ...(takeAiTitle
                  ? {
                      title:
                        result.title.length >= 3 ? result.title : raw.title,
                    }
                  : {}),
                ...(!raw.module && result.module
                  ? { module: result.module }
                  : {}),
              },
              tx,
            );
            await this.requirements.replaceCriteria(
              id,
              result.acceptanceCriteria,
              tx,
            );
          }),
      )
      .catch(async (e: unknown) => {
        const message =
          e instanceof LlmError
            ? e.message
            : 'Analysis failed. Please try again.';
        if (!(e instanceof LlmError))
          this.log.error(`Analysis of requirement ${id} failed`, e);
        await this.requirements
          .update(id, { status: 'failed', progress: null, error: message })
          .catch(() => undefined); // requirement deleted meanwhile
      });
  }
}
