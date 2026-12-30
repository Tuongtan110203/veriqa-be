import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { FileStorage } from '../../storage/file-storage';
import {
  type AttachmentKind as Kind,
  contentDisposition,
  FILE_TYPES,
  MAX_ATTACHMENT_BYTES,
  nameWithExtension,
  uploadedName,
} from '../../storage/file-types';
import { type Membership, Roles } from '../../workspaces/roles';
import { ExecutionErrors } from '../executions.errors';
import { AttachmentsRepository } from '../repositories/attachments.repository';
import { CommentsRepository } from '../repositories/comments.repository';
import { ResultsRepository } from '../repositories/results.repository';
import { RunActivityRepository } from '../repositories/run-activity.repository';
import { RunsService } from './runs.service';
import { NotificationsService } from '../../notifications/services/notifications.service';

export { MAX_ATTACHMENT_BYTES };
export const MAX_ATTACHMENTS_PER_RESULT = 20;

const clip = (s: string, n = 200) => {
  const v = s.trim();
  return v.length > n ? `${v.slice(0, n - 1)}…` : v;
};
const testName = (r: { caseCode: string | null; title: string }) =>
  r.caseCode ? `${r.caseCode} · ${r.title}` : r.title;

export type UploadedFile = {
  originalname: string;
  size: number;
  buffer: Buffer;
  /** what the sender says it is */
  mimetype?: string;
};

/** Evidence on one test of a run: uploaded files and comments. */
@Injectable()
export class EvidenceService {
  private readonly log = new Logger(EvidenceService.name);

  constructor(
    private readonly runService: RunsService,
    private readonly activity: RunActivityRepository,
    private readonly results: ResultsRepository,
    private readonly attachments: AttachmentsRepository,
    private readonly comments: CommentsRepository,
    private readonly storage: FileStorage,
    private readonly notifications: NotificationsService,
  ) {}

  // ---- attachments ----

  /**
   * Upload to storage first, then record it; a failed insert removes the stored file again.
   * `name` replaces the file name the client sent.
   */
  async upload(
    m: Membership,
    projectId: string,
    runId: string,
    resultId: string,
    file: UploadedFile | undefined,
    stepId: string | undefined,
    name?: string,
  ) {
    const test = await this.requireOpen(projectId, runId, resultId, stepId);

    const saved = await this.storeAttachment(projectId, runId, resultId, file, {
      stepId: stepId ?? null,
      uploadedBy: m.userId,
      name,
    });
    await this.activity.record(m, runId, 'evidence.added', {
      target: testName(test),
      note: `Attached "${saved.name}"`,
    });
    return saved;
  }

  /** Would these files be accepted now? The checks of `upload`, before anything is sent. */
  async assertUploadable(
    projectId: string,
    runId: string,
    resultId: string,
    names: string[],
    stepId?: string,
  ) {
    await this.requireOpen(projectId, runId, resultId, stepId);
    if (names.some((n) => !FILE_TYPES[extname(n).toLowerCase()]))
      throw ExecutionErrors.unsupportedFile();
    const stored = await this.attachments.count(resultId);
    if (stored + names.length > MAX_ATTACHMENTS_PER_RESULT)
      throw ExecutionErrors.tooManyAttachments(MAX_ATTACHMENTS_PER_RESULT);
  }

  /** The test, when evidence may be added to it: a manual run in progress, and a step of this test. */
  private async requireOpen(
    projectId: string,
    runId: string,
    resultId: string,
    stepId: string | undefined,
  ) {
    const run = await this.runService.requireManual(projectId, runId);
    if (run.status !== 'running' && run.status !== 'queued')
      throw ExecutionErrors.runClosed();
    const test = await this.requireResult(runId, resultId);
    if (stepId && !(await this.results.findStep(resultId, stepId)))
      throw ExecutionErrors.stepNotFound();
    return test;
  }

  /** Upload an attachment from the CI reporter (automated run). */
  async uploadFromCi(
    projectId: string,
    runId: string,
    resultId: string,
    file: UploadedFile | undefined,
    kindOverride?: Kind,
  ) {
    return this.storeAttachment(projectId, runId, resultId, file, {
      stepId: null,
      uploadedBy: null,
      fromCi: true,
      kindOverride,
    });
  }

  private async storeAttachment(
    projectId: string,
    runId: string,
    resultId: string,
    file: UploadedFile | undefined,
    opts: {
      stepId: string | null;
      uploadedBy: string | null;
      fromCi?: boolean;
      name?: string;
      kindOverride?: Kind;
    },
  ) {
    if (!file?.size) throw ExecutionErrors.fileRequired();
    if ((await this.attachments.count(resultId)) >= MAX_ATTACHMENTS_PER_RESULT)
      throw ExecutionErrors.tooManyAttachments(MAX_ATTACHMENTS_PER_RESULT);

    const name = opts.fromCi
      ? nameWithExtension(
          uploadedName(file.originalname),
          file.buffer,
          file.mimetype,
        )
      : (opts.name ?? uploadedName(file.originalname));
    const type = FILE_TYPES[extname(name).toLowerCase()];
    if (!type) throw ExecutionErrors.unsupportedFile();

    const key = `projects/${projectId}/runs/${runId}/${resultId}/${randomUUID()}${extname(name).toLowerCase()}`;
    await this.storage.put(key, file.buffer, type.type);
    try {
      const id = await this.attachments.insert({
        resultId,
        stepId: opts.stepId,
        kind: opts.kindOverride ?? type.kind,
        name,
        storageKey: key,
        contentType: type.type,
        sizeBytes: file.size,
        uploadedBy: opts.uploadedBy,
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
      disposition: contentDisposition(row.contentType, row.name),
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
    const test = await this.requireResult(runId, resultId);
    const row = await this.attachments.find(resultId, attachmentId);
    if (!row) throw ExecutionErrors.attachmentNotFound();
    if (row.uploadedBy !== m.userId && !Roles.atLeast(m.role, 'admin'))
      throw ExecutionErrors.notYourAttachment();
    if (run.status !== 'running' && run.status !== 'queued')
      throw ExecutionErrors.runClosed();
    await this.attachments.delete(row.id);
    await this.activity.record(m, runId, 'evidence.removed', {
      target: testName(test),
      note: `Removed "${row.name}"`,
    });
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
    const run = await this.runService.get(projectId, runId);
    const test = await this.requireResult(runId, resultId);
    const id = await this.comments.insert(resultId, m.userId, body);
    await this.activity.record(m, runId, 'comment.added', {
      target: testName(test),
      changes: [{ field: 'Comment', from: null, to: clip(body) }],
    });
    // whoever runs this test and whoever started the run hear about it
    await this.notifications.send({
      projectId,
      to: [test.assigneeId, run.createdBy?.id],
      except: m.userId,
      kind: 'mention',
      event: 'test_activity',
      title: 'New comment on a test',
      body: `${testName(test)} · ${clip(body)}`,
      href: `/executions/${runId}?project=${projectId}`,
    });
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
    const test = await this.requireResult(runId, resultId);
    await this.activity.record(m, runId, 'comment.edited', {
      target: testName(test),
      changes: [{ field: 'Comment', from: clip(row.body), to: clip(body) }],
    });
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
    const test = await this.requireResult(runId, resultId);
    await this.activity.record(m, runId, 'comment.deleted', {
      target: testName(test),
      changes: [{ field: 'Comment', from: clip(row.body), to: null }],
    });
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
