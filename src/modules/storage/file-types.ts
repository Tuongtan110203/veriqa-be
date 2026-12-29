import { extname } from 'node:path';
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

/** How the files a test attaches begin. */
const SIGNATURES: [ext: string, matches: (b: Buffer) => boolean][] = [
  ['.png', (b) => b.subarray(0, 8).toString('latin1') === '\x89PNG\r\n\x1a\n'],
  ['.jpg', (b) => b.subarray(0, 3).toString('latin1') === '\xff\xd8\xff'],
  ['.gif', (b) => /^GIF8[79]a/.test(b.subarray(0, 6).toString('latin1'))],
  [
    '.webp',
    (b) => /^RIFF[^]{4}WEBP/.test(b.subarray(0, 12).toString('latin1')),
  ],
  ['.webm', (b) => b.subarray(0, 4).toString('latin1') === '\x1aE\xdf\xa3'],
  ['.mp4', (b) => b.subarray(4, 8).toString('latin1') === 'ftyp'],
  ['.pdf', (b) => b.subarray(0, 5).toString('latin1') === '%PDF-'],
  ['.zip', (b) => b.subarray(0, 4).toString('latin1') === 'PK\x03\x04'],
];

/** Text has no signature, so the sender's word is taken; it is only ever served as text. */
const TEXT_TYPES: Record<string, string> = {
  'text/plain': '.txt',
  'text/markdown': '.md',
  'text/csv': '.csv',
  'application/json': '.json',
};

/**
 * Tests name what they attach freely ("Failure Screenshot", "took 1.5s"): a name that does not end in an
 * accepted extension gets the one of its content. Unknown content keeps its name, and is then refused.
 */
export function nameWithExtension(
  name: string,
  data: Buffer,
  claimedType = '',
) {
  if (FILE_TYPES[extname(name).toLowerCase()]) return name;
  const ext =
    SIGNATURES.find(([, matches]) => matches(data))?.[0] ??
    TEXT_TYPES[claimedType.split(';')[0].trim().toLowerCase()];
  return ext ? `${name}${ext}` : name;
}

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
