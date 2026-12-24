import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

/** Pixel work on screenshots: compare, find the changed areas, shrink for the AI. No I/O. */

const MAX_SIDE = 20_000;
const MAX_PIXELS = 30_000_000;
const CELL = 16;
const MAX_REGIONS = 8;
/** No per-row filter search: the default tries all five filters and is very slow for large images on some runtimes (Jest). */
const FAST = { filterType: 0 } as const;

/** A rectangle in percent of the frame. */
export type Rect = { x: number; y: number; w: number; h: number };
export type Region = Rect & { pixels: number };

/** Width and height from the PNG header, so a huge image is refused before it is decoded. */
export function pngSize(data: Buffer) {
  if (data.length < 24 || data.readUInt32BE(0) !== 0x89504e47) return null;
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  const ok =
    width > 0 &&
    height > 0 &&
    width <= MAX_SIDE &&
    height <= MAX_SIDE &&
    width * height <= MAX_PIXELS;
  return ok ? { width, height } : null;
}

/** The image on a larger canvas; area it does not cover is filled so that it counts as changed. */
function canvas(img: PNG, width: number, height: number, fill: number[]) {
  const out = new PNG({ width, height });
  // opaque: a transparent filler would be read as white and hide a page that grew
  out.data.fill(Buffer.from(fill));
  for (let y = 0; y < img.height; y++)
    img.data.copy(
      out.data,
      y * width * 4,
      y * img.width * 4,
      (y + 1) * img.width * 4,
    );
  return out;
}

function paint(img: PNG, r: Rect) {
  const x0 = Math.max(0, Math.floor((r.x / 100) * img.width));
  const x1 = Math.min(img.width, Math.ceil(((r.x + r.w) / 100) * img.width));
  const y0 = Math.max(0, Math.floor((r.y / 100) * img.height));
  const y1 = Math.min(img.height, Math.ceil(((r.y + r.h) / 100) * img.height));
  for (let y = y0; y < y1; y++)
    img.data.fill(128, (y * img.width + x0) * 4, (y * img.width + x1) * 4);
}

/** Neighbouring changed cells become one box. */
function regionsOf(
  counts: Int32Array,
  cols: number,
  width: number,
  height: number,
) {
  const rows = counts.length / cols;
  const seen = new Uint8Array(counts.length);
  const found: Region[] = [];
  for (let start = 0; start < counts.length; start++) {
    if (!counts[start] || seen[start]) continue;
    let [left, right, top, bottom, pixels] = [cols, 0, rows, 0, 0];
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      const cx = i % cols;
      const cy = Math.floor(i / cols);
      left = Math.min(left, cx);
      right = Math.max(right, cx);
      top = Math.min(top, cy);
      bottom = Math.max(bottom, cy);
      pixels += counts[i];
      // a gap of one cell still belongs to the same change
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const nx = cx + dx;
          const ny = cy + dy;
          const n = ny * cols + nx;
          if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
          if (counts[n] && !seen[n]) {
            seen[n] = 1;
            stack.push(n);
          }
        }
    }
    const x = left * CELL;
    const y = top * CELL;
    found.push({
      x: (x / width) * 100,
      y: (y / height) * 100,
      w: ((Math.min(width, (right + 1) * CELL) - x) / width) * 100,
      h: ((Math.min(height, (bottom + 1) * CELL) - y) / height) * 100,
      pixels,
    });
  }
  return found
    .sort((a, b) => b.pixels - a.pixels)
    .slice(0, MAX_REGIONS)
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

/** What a changed pixel looks like on the diff mask (red-500). */
const DIFF_COLOR: [number, number, number] = [239, 68, 68];

export function compareImages(before: Buffer, after: Buffer, masks: Rect[]) {
  const a = PNG.sync.read(before);
  const b = PNG.sync.read(after);
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  // two different fills: area only one image has is a difference
  const left = canvas(a, width, height, [255, 0, 255, 255]);
  const right = canvas(b, width, height, [0, 255, 0, 255]);
  for (const m of masks) {
    paint(left, m);
    paint(right, m);
  }
  const diff = new PNG({ width, height });
  // a mask: changed pixels on a transparent background (the FE lays it over a faded
  // screenshot); anti-aliased edges are not differences and are not drawn
  const changed = pixelmatch(left.data, right.data, diff.data, width, height, {
    threshold: 0.1,
    diffMask: true,
    diffColor: DIFF_COLOR,
  });
  const cols = Math.ceil(width / CELL);
  const counts = new Int32Array(cols * Math.ceil(height / CELL));
  for (let i = 0; i < diff.data.length; i += 4) {
    // only changed pixels are drawn (opaque) on the mask
    if (diff.data[i + 3] === 0) continue;
    const p = i / 4;
    counts[
      Math.floor(Math.floor(p / width) / CELL) * cols +
        Math.floor((p % width) / CELL)
    ]++;
  }
  return {
    ratio: changed / (width * height),
    area: width * height,
    diff: changed ? PNG.sync.write(diff, FAST) : null,
    regions: changed ? regionsOf(counts, cols, width, height) : [],
  };
}

/** Scales down so the longest side fits; models do not need more and large images cost more. */
export function shrink(data: Buffer, max = 1568) {
  const img = PNG.sync.read(data);
  const factor = Math.max(img.width, img.height) / max;
  if (factor <= 1) return data;
  const width = Math.max(1, Math.round(img.width / factor));
  const height = Math.max(1, Math.round(img.height / factor));
  const out = new PNG({ width, height });
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const from =
        (Math.min(img.height - 1, Math.floor(y * factor)) * img.width +
          Math.min(img.width - 1, Math.floor(x * factor))) *
        4;
      img.data.copy(out.data, (y * width + x) * 4, from, from + 4);
    }
  return PNG.sync.write(out, FAST);
}
