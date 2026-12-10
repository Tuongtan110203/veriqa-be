import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import type { resultAttachments } from '../../../db/schema';
import { FileStorage } from '../../storage/file-storage';
import { type Membership, Roles } from '../../workspaces/roles';
import { ExecutionErrors } from '../executions.errors';
import { AttachmentsRepository } from '../repositories/attachments.repository';
import { CommentsRepository } from '../repositories/comments.repository';
import { ResultsRepository } from '../repositories/results.repository';
import { RunsService } from './runs.service';

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_RESULT = 20;

type Kind = (typeof resultAttachments.$inferSelect)['kind'];
/**
 * Accepted files by extension → the content type we serve them with (never the browser's claim) and kind.
 * No HTML/SVG: they could run scripts when opened from the API origin.
 */
const TYPES: Record<string, { type: string; kind: Kind }> = {
  '.png': { type: 'image/png', kind: 'screenshot' },
  '.jpg': { type: 'image/jpeg', kind: 'screenshot' },
  '.jpeg': { type: 'image/jpeg', kind: 'screenshot' },
  '.gif': { type: 'image/gif', kind: 'screenshot' },
  '.webp': { type: 'image/webp', kind: 'screenshot' },
  '.mp4': { type: 'video/mp4', kind: 'video' },
  '.webm': { type: 'video/webm', kind: 'video' },
  '.mov': { type: 'video/quicktime', kind: 'video' },
  '.pdf': { type: 'application/pdf', kind: 'other' },
  '.txt': { type: 'text/plain; charset=utf-8', kind: 'log' },
  '.log': { type: 'text/plain; charset=utf-8', kind: 'log' },
  '.csv': { type: 'text/plain; charset=utf-8', kind: 'other' },
  '.md': { type: 'text/plain; charset=utf-8', kind: 'other' },
  '.json': { type: 'application/json', kind: 'other' },
  '.har': { type: 'application/json', kind: 'log' },
  '.zip': { type: 'application/zip', kind: 'trace' },
};
/** Opened in the browser; anything else downloads. */
const INLINE = /^(image\/|video\/|application\/pdf|text\/plain)/;

export type UploadedFile = {
  originalname: string;
  size: number;
  buffer: Buffer;
};

/** Evidence on one test of a run: uploaded files and comments. */
@Injectable()
export class EvidenceService {
  private readonly log = new Logger(EvidenceService.name);

  constructor(
    private readonly runService: RunsService,
    private readonly results: ResultsRepository,
    private readonly attachments: AttachmentsRepository,
    private readonly comments: CommentsRepository,
    private readonly storage: FileStorage,
  ) {}

  // ---- attachments ----

  /** Upload to storage first, then record it; a failed insert removes the stored file again. */
  async upload(
    m: Membership,
    projectId: string,
    runId: string,
    resultId: string,
    file: UploadedFile | undefined,
    stepId: string | undefined,
  ) {
    if (!file?.size) throw ExecutionErrors.fileRequired();
    const run = await this.runService.requireManual(projectId, runId);
    if (run.status !== 'running' && run.status !== 'queued')
      throw ExecutionErrors.runClosed();
    await this.requireResult(runId, resultId);
    if (stepId && !(await this.results.findStep(resultId, stepId)))
      throw ExecutionErrors.stepNotFound();
    if ((await this.attachments.count(resultId)) >= MAX_ATTACHMENTS_PER_RESULT)
      throw ExecutionErrors.tooManyAttachments(MAX_ATTACHMENTS_PER_RESULT);

    // multer decodes multipart file names as latin1; browsers send UTF-8 (Vietnamese names).
    const name =
      Buffer.from(file.originalname, 'latin1')
        .toString('utf8')
        .replace(/[\\/\0\r\n]/g, '_')
        .slice(-200) || 'file';
    const type = TYPES[extname(name).toLowerCase()];
    if (!type) throw ExecutionErrors.unsupportedFile();

    const key = `projects/${projectId}/runs/${runId}/${resultId}/${randomUUID()}${extname(name).toLowerCase()}`;
    await this.storage.put(key, file.buffer, type.type);
    try {
      const id = await this.attachments.insert({
        resultId,
        stepId: stepId ?? null,
        kind: type.kind,
        name,
        storageKey: key,
        contentType: type.type,
        sizeBytes: file.size,
        uploadedBy: m.userId,
      });
      return (await this.attachments.list(resultId)).find((a) => a.id === id)!;
    } catch (e) {
      await this.storage.delete([key]).catch(() => undefined);
      throw e;
    }
  }

  /** The file's bytes plus the headers to serve it with. */
  async download(
    projectId: string,
    runId: string,
    resultId: string,
    attachmentId: string,
  ) {
    await this.runService.get(projectId, runId);
    await this.requireResult(runId, resultId);
    const row = await this.attachments.find(resultId, attachmentId);
    if (!row) throw ExecutionErrors.attachmentNotFound();
    const obj = await this.storage.get(row.storageKey);
    if (!obj) {
      this.log.warn(
        `Attachment ${row.id}: ${row.storageKey} missing in storage`,
      );
      throw ExecutionErrors.attachmentNotFound();
    }
    return {
      stream: obj.body,
      type: row.contentType,
      length: Number(row.sizeBytes),
      disposition: `${INLINE.test(row.contentType) ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.name)}`,
    };
  }

  /** The uploader or an admin; allowed while the run is open. */
  async deleteAttachment(
    m: Membership,
    projectId: string,
    runId: string,
    resultId: string,
    attachmentId: string,
  ) {
    const run = await this.runService.requireManual(projectId, runId);
    await this.requireResult(runId, resultId);
    const row = await this.attachments.find(resultId, attachmentId);
    if (!row) throw ExecutionErrors.attachmentNotFound();
    if (row.uploadedBy !== m.userId && !Roles.atLeast(m.role, 'admin'))
      throw ExecutionErrors.notYourAttachment();
    if (run.status !== 'running' && run.status !== 'queued')
      throw ExecutionErrors.runClosed();
    await this.attachments.delete(row.id);
    await this.storage
      .delete([row.storageKey])
      .catch((e: unknown) =>
        this.log.warn(
          `${row.storageKey} not removed from storage — ${String(e)}`,
        ),
      );
  }

  // ---- comments (allowed on completed runs too) ----

  async listComments(projectId: string, runId: string, resultId: string) {
    await this.runService.get(projectId, runId);
    await this.requireResult(runId, resultId);
    return this.comments.list(resultId);
  }

  async addComment(
    m: Membership,
    projectId: string,
    runId: string,
    resultId: string,
    body: string,
  ) {
    await this.runService.get(projectId, runId);
    await this.requireResult(runId, resultId);
    const id = await this.comments.insert(resultId, m.userId, body);
    return this.comments.get(id);
  }

  /** Only the author edits. */
  async editComment(
    m: Membership,
    projectId: string,
    runId: string,
    resultId: string,
    commentId: string,
    body: string,
  ) {
    const row = await this.requireComment(
      projectId,
      runId,
      resultId,
      commentId,
    );
    if (row.authorId !== m.userId) throw ExecutionErrors.notYourComment();
    await this.comments.update(commentId, body);
    return this.comments.get(commentId);
  }

  /** The author or an admin. */
  async deleteComment(
    m: Membership,
    projectId: string,
    runId: string,
    resultId: string,
    commentId: string,
  ) {
    const row = await this.requireComment(
      projectId,
      runId,
      resultId,
      commentId,
    );
    if (row.authorId !== m.userId && !Roles.atLeast(m.role, 'admin'))
      throw ExecutionErrors.notYourComment();
    await this.comments.delete(commentId);
  }

  private async requireComment(
    projectId: string,
    runId: string,
    resultId: string,
    commentId: string,
  ) {
    await this.runService.get(projectId, runId);
    await this.requireResult(runId, resultId);
    const row = await this.comments.findRow(resultId, commentId);
    if (!row) throw ExecutionErrors.commentNotFound();
    return row;
  }

  private async requireResult(runId: string, resultId: string) {
    const row = await this.results.findRow(runId, resultId);
    if (!row) throw ExecutionErrors.resultNotFound();
    return row;
  }
}
