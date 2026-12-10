import { Injectable, Logger } from '@nestjs/common';
import { AppException } from '../../../common/app.exception';
import { UnitOfWork } from '../../../db/database.module';
import { LlmError } from '../../ai/llm-client';
import { AiJobsService } from '../../ai/services/ai-jobs.service';
import { TestCasesService } from '../../test-management/services/test-cases.service';
import type { Membership } from '../../workspaces/roles';
import type {
  LinkTestCaseDto,
  UpdateRequirementDto,
  UploadRequirementDto,
} from '../dto/requirements.dto';
import {
  ANALYSIS_SCHEMA,
  ANALYSIS_SYSTEM,
  AnalysisResult,
  analysisPrompt,
} from '../prompts';
import { RequirementsRepository } from '../repositories/requirements.repository';
import { RequirementErrors } from '../requirements.errors';
import { DocumentTextService } from './document-text.service';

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

  async remove(projectId: string, id: string) {
    await this.require(projectId, id);
    await this.requirements.remove(id);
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
