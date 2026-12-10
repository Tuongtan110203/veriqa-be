import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { FileStorage } from '../../storage/file-storage';
import {
  presentWorkspace,
  WorkspacesRepository,
} from '../repositories/workspaces.repository';
import type { Membership } from '../roles';
import { WorkspaceErrors } from '../workspaces.errors';

/** Max upload size; the FE crops and resizes to 256 px first, so real logos are a few KB. */
export const MAX_LOGO_BYTES = 1024 * 1024;

/** Image type from the file's first bytes (never trust the browser's claim; no SVG — it can carry scripts). */
export function sniffImage(buf: Buffer): { type: string; ext: string } | null {
  if (
    buf.length >= 8 &&
    buf
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return { type: 'image/png', ext: 'png' };
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)
    return { type: 'image/jpeg', ext: 'jpg' };
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  )
    return { type: 'image/webp', ext: 'webp' };
  return null;
}

/** Workspace logo in object storage: upload (replaces), remove, serve to members. */
@Injectable()
export class WorkspaceLogoService {
  private readonly log = new Logger(WorkspaceLogoService.name);

  constructor(
    private readonly workspaces: WorkspacesRepository,
    private readonly storage: FileStorage,
  ) {}

  async upload(
    m: Membership,
    file: { buffer: Buffer; size: number } | undefined,
  ) {
    if (!file?.size) throw WorkspaceErrors.logoRequired();
    const image = sniffImage(file.buffer);
    if (!image) throw WorkspaceErrors.logoUnsupported();

    const key = `workspaces/${m.workspaceId}/logo-${randomUUID()}.${image.ext}`;
    await this.storage.put(key, file.buffer, image.type);
    const res = await this.workspaces.setLogo(m.workspaceId, key);
    if (!res) {
      await this.storage.delete([key]).catch(() => undefined);
      throw WorkspaceErrors.notFound();
    }
    await this.dropOld(res.previousKey);
    return { ...presentWorkspace(res.row), role: m.role };
  }

  async remove(m: Membership) {
    const res = await this.workspaces.setLogo(m.workspaceId, null);
    if (!res) throw WorkspaceErrors.notFound();
    await this.dropOld(res.previousKey);
    return { ...presentWorkspace(res.row), role: m.role };
  }

  async get(m: Membership) {
    const ws = await this.workspaces.findById(m.workspaceId);
    if (!ws?.logoKey) throw WorkspaceErrors.logoNotFound();
    const obj = await this.storage.get(ws.logoKey);
    if (!obj) throw WorkspaceErrors.logoNotFound();
    const ext = ws.logoKey.split('.').pop();
    const type =
      ext === 'png'
        ? 'image/png'
        : ext === 'webp'
          ? 'image/webp'
          : 'image/jpeg';
    return { stream: obj.body, type };
  }

  private async dropOld(key: string | null) {
    if (key)
      await this.storage
        .delete([key])
        .catch((e: unknown) =>
          this.log.warn(`Old logo ${key} not removed — ${String(e)}`),
        );
  }
}
