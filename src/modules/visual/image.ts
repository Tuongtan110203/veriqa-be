import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { CELL, CONTENT, labelChanges, type Move, MOVED } from './moves';

/** Pixel work on screenshots: compare, find the changed areas, shrink for the AI. No I/O. */

const MAX_SIDE = 20_000;
const MAX_PIXELS = 30_000_000;
const MAX_REGIONS = 8;
/** On top of the changed areas: moves are told apart, so they never push a real change off the list. */
const MAX_MOVED_REGIONS = 4;
/** Fewer changed pixels than this next to moved content is a rendering leftover, not an area of its own. */
const SPECK = 6;
/** No per-row filter search: the default tries all five filters and is very slow for large images on some runtimes (Jest). */
const FAST = { filterType: 0 } as const;

/** A rectangle in percent of the frame. */
export type Rect = { x: number; y: number; w: number; h: number };
/** `moved`: what was there before is found again, `move` pixels further right / down (negative: left / up). */
export type Region = Rect & {
  pixels: number;
  change: 'moved' | 'content';
  move: Move | null;
};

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

/** Greys out an ignored area and remembers which pixels that were. */
function paint(img: PNG, r: Rect, ignored: Uint8Array) {
  const x0 = Math.max(0, Math.floor((r.x / 100) * img.width));
  const x1 = Math.min(img.width, Math.ceil(((r.x + r.w) / 100) * img.width));
  const y0 = Math.max(0, Math.floor((r.y / 100) * img.height));
  const y1 = Math.min(img.height, Math.ceil(((r.y + r.h) / 100) * img.height));
  for (let y = y0; y < y1; y++) {
    img.data.fill(128, (y * img.width + x0) * 4, (y * img.width + x1) * 4);
    ignored.fill(1, y * img.width + x0, y * img.width + x1);
  }
}

type Box = Rect & { pixels: number; cells: number[] };

/** Neighbouring changed cells become one box; `joins` can keep two neighbours apart. */
function boxesOf(
  counts: Int32Array,
  cols: number,
  width: number,
  height: number,
  gap: number,
  joins: (a: number, b: number) => boolean = () => true,
) {
  const rows = counts.length / cols;
  const seen = new Uint8Array(counts.length);
  const found: Box[] = [];
  for (let start = 0; start < counts.length; start++) {
    if (!counts[start] || seen[start]) continue;
    let [left, right, top, bottom, pixels] = [cols, 0, rows, 0, 0];
    const cells: number[] = [];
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
      cells.push(i);
      for (let dy = -gap; dy <= gap; dy++)
        for (let dx = -gap; dx <= gap; dx++) {
          const nx = cx + dx;
          const ny = cy + dy;
          const n = ny * cols + nx;
          if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
          if (counts[n] && !seen[n] && joins(i, n)) {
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
      cells,
    });
  }
  return found.sort((a, b) => b.pixels - a.pixels);
}

/** The areas a reviewer looks at: content that changed, and content that only moved (one area per move). */
function regionsOf(
  labels: Uint8Array,
  moves: Move[],
  width: number,
  height: number,
): Region[] {
  const cols = Math.ceil(width / CELL);
  const size = cols * Math.ceil(height / CELL);
  const content = new Int32Array(size);
  const moved = new Int32Array(size);
  /** pixels per move, per cell */
  const byMove = moves.map(() => new Int32Array(size));
  for (let p = 0; p < labels.length; p++) {
    if (!labels[p]) continue;
    const cell =
      Math.floor(Math.floor(p / width) / CELL) * cols +
      Math.floor((p % width) / CELL);
    if (labels[p] === CONTENT) content[cell]++;
    else {
      moved[cell]++;
      byMove[labels[p] - MOVED][cell]++;
    }
  }
  const most = (cells: number[]) => {
    let best = 0;
    let max = -1;
    byMove.forEach((counts, k) => {
      const n = cells.reduce((sum, c) => sum + counts[c], 0);
      if (n > max) [best, max] = [k, n];
    });
    return best;
  };
  const main = new Int16Array(size);
  for (let c = 0; c < size; c++) if (moved[c]) main[c] = most([c]);
  // half pixels in a layout round to 15 px here and 16 px there: still one move
  const together = (a: number, b: number) => {
    const [m, n] = [moves[main[a]], moves[main[b]]];
    return Math.abs(m.x - n.x) <= 1 && Math.abs(m.y - n.y) <= 1;
  };

  const changedBoxes = boxesOf(content, cols, width, height, 2);
  const movedBoxes = boxesOf(moved, cols, width, height, 4, together);
  const plain = ({ x, y, w, h, pixels }: Box) => ({ x, y, w, h, pixels });
  const real = (b: Box) => !moves.length || b.pixels >= SPECK;
  const regions = [
    ...changedBoxes
      .filter(real)
      .slice(0, MAX_REGIONS)
      .map((b) => ({ ...plain(b), change: 'content' as const, move: null })),
    ...movedBoxes
      .filter(real)
      .slice(0, MAX_MOVED_REGIONS)
      .map((b) => ({
        ...plain(b),
        change: 'moved' as const,
        move: moves[most(b.cells)],
      })),
  ];
  return regions.sort((a, b) => a.y - b.y || a.x - b.x);
}

/** What a changed pixel looks like on the diff mask: red-500 = different, amber-500 = only moved. */
const DIFF_COLOR: [number, number, number] = [239, 68, 68];
const MOVED_COLOR = [245, 158, 11, 255];

export function compareImages(before: Buffer, after: Buffer, masks: Rect[]) {
  const a = PNG.sync.read(before);
  const b = PNG.sync.read(after);
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  // two different fills: area only one image has is a difference
  const left = canvas(a, width, height, [255, 0, 255, 255]);
  const right = canvas(b, width, height, [0, 255, 0, 255]);
  const ignored = new Uint8Array(width * height);
  for (const m of masks) {
    paint(left, m, ignored);
    paint(right, m, ignored);
  }
  const diff = new PNG({ width, height });
  // a mask: changed pixels on a transparent background (the FE lays it over a faded
  // screenshot); anti-aliased edges are not differences and are not drawn
  const changed = pixelmatch(left.data, right.data, diff.data, width, height, {
    threshold: 0.1,
    diffMask: true,
    diffColor: DIFF_COLOR,
  });
  const ratio = changed / (width * height);
  const area = width * height;
  if (!changed) return { ratio, area, diff: null, regions: [] as Region[] };

  // only changed pixels are drawn (opaque) on the mask
  const mask = new Uint8Array(area);
  for (let p = 0; p < area; p++) if (diff.data[p * 4 + 3]) mask[p] = 1;
  const { labels, moves } = labelChanges({
    before: { data: left.data, width: a.width, height: a.height },
    after: { data: right.data, width: b.width, height: b.height },
    width,
    height,
    changed: mask,
    ignored,
  });
  for (let p = 0; p < area; p++)
    if (labels[p] >= MOVED) diff.data.set(MOVED_COLOR, p * 4);
  return {
    ratio,
    area,
    diff: PNG.sync.write(diff, FAST),
    regions: regionsOf(labels, moves, width, height),
  };
}

/** The diff mask over a faded grey screenshot: one picture that explains itself, for a bug report. */
export function overlayDiff(screenshot: Buffer, mask: Buffer) {
  const page = PNG.sync.read(screenshot);
  const out = PNG.sync.read(mask);
  for (let y = 0; y < out.height; y++)
    for (let x = 0; x < out.width; x++) {
      const i = (y * out.width + x) * 4;
      if (out.data[i + 3]) continue;
      const j = (y * page.width + x) * 4;
      const grey =
        x < page.width && y < page.height
          ? (page.data[j] + page.data[j + 1] + page.data[j + 2]) / 3
          : 255;
      const v = Math.round(255 - (255 - grey) * 0.3);
      out.data.set([v, v, v, 255], i);
    }
  return PNG.sync.write(out, FAST);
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
