import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { FileStorage } from '../../storage/file-storage';
import {
  type AttachmentKind,
  contentDisposition,
  FILE_TYPES,
  uploadedName,
} from '../../storage/file-types';
import { type Membership, Roles } from '../../workspaces/roles';
import { BugErrors } from '../bugs.errors';
import { BugsRepository } from '../repositories/bugs.repository';

export const MAX_ATTACHMENTS_PER_BUG = 20;

export type UploadedBugFile = {
  originalname: string;
  size: number;
  buffer: Buffer;
};

const keyFor = (projectId: string, bugId: string, name: string) =>
  `projects/${projectId}/bugs/${bugId}/${randomUUID()}${extname(name).toLowerCase()}`;

/** Evidence files of a bug. */
@Injectable()
export class BugAttachmentsService {
  private readonly log = new Logger(BugAttachmentsService.name);

  constructor(
    private readonly bugs: BugsRepository,
    private readonly storage: FileStorage,
  ) {}

  async upload(
    m: Membership,
    projectId: string,
    bugId: string,
    file: UploadedBugFile | undefined,
  ) {
    await this.requireBug(projectId, bugId);
    if (!file?.size) throw BugErrors.fileRequired();
    const name = uploadedName(file.originalname);
    const type = FILE_TYPES[extname(name).toLowerCase()];
    if (!type) throw BugErrors.unsupportedFile();
    const existing = await this.bugs.attachments(bugId);
    if (existing.length >= MAX_ATTACHMENTS_PER_BUG)
      throw BugErrors.tooManyAttachments(MAX_ATTACHMENTS_PER_BUG);

    const id = await this.store(
      keyFor(projectId, bugId, name),
      file.buffer,
      type.type,
      { bugId, name, kind: type.kind, uploadedBy: m.userId },
    );
    return (await this.bugs.attachments(bugId)).find((a) => a.id === id)!;
  }

  /**
   * Own copies of a failed test's files. A file that cannot be copied is skipped and logged: the bug
   * report itself matters more than one screenshot.
   */
  async copyFromResult(
    m: Membership,
    projectId: string,
    bugId: string,
    resultId: string,
  ) {
    const files = await this.bugs.resultFiles(resultId);
    for (const f of files.slice(0, MAX_ATTACHMENTS_PER_BUG)) {
      try {
        const obj = await this.storage.get(f.storageKey);
        if (!obj) throw new Error('missing in storage');
        await this.store(
          keyFor(projectId, bugId, f.name),
          await buffer(obj.body),
          f.contentType,
          { bugId, name: f.name, kind: f.kind, uploadedBy: m.userId },
        );
      } catch (e) {
        this.log.warn(`${f.storageKey} not copied to the bug — ${String(e)}`);
      }
    }
  }

  /** Pictures made for this bug. Skipped and logged on failure, like the files of a failed test. */
  async addImages(
    m: Membership,
    projectId: string,
    bugId: string,
    images: { name: string; body: Buffer }[],
  ) {
    for (const { name, body } of images)
      await this.store(keyFor(projectId, bugId, name), body, 'image/png', {
        bugId,
        name,
        kind: FILE_TYPES['.png'].kind,
        uploadedBy: m.userId,
      }).catch((e: unknown) =>
        this.log.warn(`${name} not added to the bug — ${String(e)}`),
      );
  }

  async download(projectId: string, bugId: string, attachmentId: string) {
    await this.requireBug(projectId, bugId);
    const row = await this.bugs.findAttachment(bugId, attachmentId);
    if (!row) throw BugErrors.attachmentNotFound();
    const obj = await this.storage.get(row.storageKey);
    if (!obj) throw BugErrors.attachmentNotFound();
    return {
      stream: obj.body,
      type: row.contentType,
      length: Number(row.sizeBytes),
      disposition: contentDisposition(row.contentType, row.name),
    };
  }

  /** The uploader or an admin. */
  async delete(
    m: Membership,
    projectId: string,
    bugId: string,
    attachmentId: string,
  ) {
    await this.requireBug(projectId, bugId);
    const row = await this.bugs.findAttachment(bugId, attachmentId);
    if (!row) throw BugErrors.attachmentNotFound();
    if (row.uploadedBy !== m.userId && !Roles.atLeast(m.role, 'admin'))
      throw BugErrors.notAllowed();
    await this.bugs.deleteAttachment(row.id);
    await this.removeFromStorage([row.storageKey]);
  }

  async removeFromStorage(keys: string[]) {
    if (!keys.length) return;
    await this.storage
      .delete(keys)
      .catch((e: unknown) =>
        this.log.warn(`${keys.join()} not removed from storage — ${String(e)}`),
      );
  }

  /**
   * A file copied from Jira. Its type was checked by the caller; `externalId` (the Jira attachment id) stops a
   * second copy. Returns false when the type is not accepted.
   */
  async storeExternal(
    projectId: string,
    bugId: string,
    file: {
      name: string;
      body: Buffer;
      externalId: string;
      uploadedBy: string;
    },
  ) {
    const name = file.name.replace(/[\\/\0\r\n]/g, '_').slice(-200) || 'file';
    const type = FILE_TYPES[extname(name).toLowerCase()];
    if (!type) return false;
    await this.store(keyFor(projectId, bugId, name), file.body, type.type, {
      bugId,
      name,
      kind: type.kind,
      uploadedBy: file.uploadedBy,
      externalId: file.externalId,
    });
    return true;
  }

  /** Storage first, then the row; a failed insert removes the stored file again. */
  private async store(
    key: string,
    body: Buffer,
    contentType: string,
    row: {
      bugId: string;
      name: string;
      kind: AttachmentKind;
      uploadedBy: string;
      externalId?: string;
    },
  ) {
    await this.storage.put(key, body, contentType);
    try {
      return await this.bugs.addAttachment({
        ...row,
        storageKey: key,
        contentType,
        sizeBytes: body.length,
      });
    } catch (e) {
      await this.removeFromStorage([key]);
      throw e;
    }
  }

  private async requireBug(projectId: string, bugId: string) {
    if (!(await this.bugs.find(projectId, bugId))) throw BugErrors.notFound();
  }
}
