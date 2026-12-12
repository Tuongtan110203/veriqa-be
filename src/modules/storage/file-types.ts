import type { resultAttachments } from '../../db/schema';

/** Rules for evidence files (test results and bugs). */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export type AttachmentKind = (typeof resultAttachments.$inferSelect)['kind'];

/**
 * Accepted files by extension → the content type we serve them with (never the browser's claim) and kind.
 * No HTML/SVG: they could run scripts when opened from the API origin.
 */
export const FILE_TYPES: Record<
  string,
  { type: string; kind: AttachmentKind }
> = {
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

export const contentDisposition = (type: string, name: string) =>
  `${INLINE.test(type) ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`;

/** multer decodes multipart file names as latin1; browsers send UTF-8 (Vietnamese names). */
export const uploadedName = (originalname: string) =>
  Buffer.from(originalname, 'latin1')
    .toString('utf8')
    .replace(/[\\/\0\r\n]/g, '_')
    .slice(-200) || 'file';
