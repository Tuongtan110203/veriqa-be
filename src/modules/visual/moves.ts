/**
 * Tells "the same thing, somewhere else" apart from "something different". A plain pixel comparison cannot: a heading
 * that grows by 24 px pushes everything below it, and every pushed line then differs twice (old place, new place).
 *
 * How: a changed 16×16 cell that is found again, whole, a few pixels up/down or left/right — in a place that changed
 * too — proves a move by that offset. Changed pixels near such a cell are "moved" when that offset explains them, and
 * "content" otherwise. In doubt a pixel is content: calling a real change a move would hide it. Pure, no I/O.
 */

export const CELL = 16;
/** How far a move is looked for. Layout is pushed along one axis first. */
const MAX_DOWN = 600;
const MAX_ACROSS = 200;
/** Cells asked "where did you come from"; enough to find every offset that matters on a long page. */
const MAX_PROBES = 600;
/** … and how far aside something that was also pushed up or down. */
const MAX_ASIDE = 48;
const MAX_OFFSETS = 24;
/** Pixels that must stand out in a cell (text, an edge): an empty cell is found everywhere. */
const MIN_DETAIL = 12;
/** A proven move speaks for changed pixels up to this many cells away. */
const REACH = 3;

export type Move = { x: number; y: number };

/** "16 px down", "6 px left and 35 px down". */
export const describeMove = ({ x, y }: Move) =>
  [
    x && `${Math.abs(x)} px ${x > 0 ? 'right' : 'left'}`,
    y && `${Math.abs(y)} px ${y > 0 ? 'down' : 'up'}`,
  ]
    .filter(Boolean)
    .join(' and ');

/** Along one axis, the nearest first. */
const STRAIGHT: Move[] = [];
for (let d = 1; d <= MAX_DOWN; d++) {
  STRAIGHT.push({ x: 0, y: d }, { x: 0, y: -d });
  if (d <= MAX_ACROSS) STRAIGHT.push({ x: d, y: 0 }, { x: -d, y: 0 });
}

/** One of the two screenshots on the shared canvas; its real size may be smaller than the canvas. */
export type Frame = { data: Uint8Array; width: number; height: number };

export const NOT_CHANGED = 0;
export const CONTENT = 1;
/** A label from here on means: moved by `moves[label - MOVED]`. */
export const MOVED = 2;

type Pixels = {
  px: Uint32Array;
  rgba: Uint8Array;
  width: number;
  height: number;
};

type Cell = {
  /** pixel indexes, the ones that stand out first */
  pixels: Int32Array;
  detail: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
};

const LIMIT = 35215 * 0.1 * 0.1;

/** The colour distance of pixelmatch at threshold 0.1, so both steps agree on what "the same colour" is. */
function alike(a: Pixels, i: number, b: Pixels, j: number) {
  if (a.px[i] === b.px[j]) return true;
  const r = a.rgba[i * 4] - b.rgba[j * 4];
  const g = a.rgba[i * 4 + 1] - b.rgba[j * 4 + 1];
  const bl = a.rgba[i * 4 + 2] - b.rgba[j * 4 + 2];
  const y = r * 0.29889531 + g * 0.58662247 + bl * 0.11448223;
  const u = r * 0.59597799 - g * 0.2741761 - bl * 0.32180189;
  const v = r * 0.21147017 - g * 0.52261711 + bl * 0.31114694;
  return 0.5053 * y * y + 0.299 * u * u + 0.1957 * v * v <= LIMIT;
}

/** 32-bit view of the pixels (copied only when the buffer is not aligned). */
function view(f: Frame): Pixels {
  const rgba =
    f.data.byteOffset % 4 === 0 ? f.data : Uint8Array.from(f.data.values());
  return {
    px: new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.byteLength >> 2),
    rgba,
    width: f.width,
    height: f.height,
  };
}

/**
 * Labels every changed pixel. `changed` and `ignored` (areas people masked) have one entry per canvas pixel.
 */
export function labelChanges(input: {
  before: Frame;
  after: Frame;
  /** the canvas both frames are laid on */
  width: number;
  height: number;
  changed: Uint8Array;
  ignored: Uint8Array;
}): { labels: Uint8Array; moves: Move[] } {
  const { width, height, changed, ignored } = input;
  const before = view(input.before);
  const after = view(input.after);
  const cols = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);

  const cellAt = (x: number, y: number) =>
    Math.floor(y / CELL) * cols + Math.floor(x / CELL);

  const known = (f: Pixels, x: number, y: number) =>
    x >= 0 &&
    y >= 0 &&
    x < f.width &&
    y < f.height &&
    ignored[y * width + x] === 0;
  const anyIgnored = ignored.includes(1);
  /**
   * Ignored, or below / right of what the screenshot shows: nobody can tell, and nothing says it is different.
   */
  const hidden = (f: Pixels, x: number, y: number) =>
    x >= f.width ||
    y >= f.height ||
    (x >= 0 && y >= 0 && ignored[y * width + x] === 1);

  /**
   * Above the top (or left of the edge) the background goes on: the gap a push opens there is no news, a banner is.
   */
  const edge = (x: number, y: number) =>
    Math.max(0, y) * width + Math.max(0, x);

  const scratch = new Int32Array(CELL * CELL);
  /** A cell's pixels, the ones that stand out from its background first; null when hardly any do. */
  const cellOf = (f: Pixels, c: number): Cell | null => {
    const x0 = (c % cols) * CELL;
    const y0 = Math.floor(c / cols) * CELL;
    const x1 = Math.min(x0 + CELL, width);
    const y1 = Math.min(y0 + CELL, height);
    let n = 0;
    // the colour that wins the vote is the background whenever it covers half of the cell
    let background = -1;
    let lead = 0;
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        if (!known(f, x, y)) continue;
        const p = y * width + x;
        scratch[n++] = p;
        if (!lead) background = p;
        lead += f.px[p] === f.px[background] ? 1 : -1;
      }
    // a faint shadow is not detail: it looks like the background, here and everywhere else
    const pixels = new Int32Array(n);
    let detail = 0;
    let rest = n;
    for (let k = 0; k < n; k++)
      if (alike(f, scratch[k], f, background)) pixels[--rest] = scratch[k];
      else pixels[detail++] = scratch[k];
    if (detail < MIN_DETAIL) return null;
    return { pixels, detail, x0, y0, x1, y1 };
  };

  /** Is this whole cell of `a` found in `b`, (dx, dy) further, and did that place change as well? */
  const found = (a: Pixels, b: Pixels, cell: Cell, dx: number, dy: number) => {
    const { pixels } = cell;
    const budget = Math.min(4, cell.detail >> 2);
    const inside =
      !anyIgnored &&
      cell.x0 + dx >= 0 &&
      cell.y0 + dy >= 0 &&
      cell.x1 + dx <= b.width &&
      cell.y1 + dy <= b.height;
    const by = dy * width + dx;
    let off = 0;
    let unknown = 0;
    let there = 0;
    for (let k = 0; k < pixels.length; k++) {
      const p = pixels[k];
      if (!inside && !known(b, (p % width) + dx, Math.floor(p / width) + dy)) {
        // cut off by the edge of the screenshot or ignored: most of the cell must still be visible
        if (++unknown > pixels.length >> 2) return false;
        continue;
      }
      const q = p + by;
      if (a.px[p] !== b.px[q] && !alike(a, p, b, q) && ++off > budget)
        return false;
      there |= changed[q];
    }
    return there === 1;
  };

  // ── 1. which offsets occur at all ──
  const touched = new Uint8Array(cols * rows);
  for (let p = 0; p < changed.length; p++)
    if (changed[p]) touched[cellAt(p % width, Math.floor(p / width))] = 1;
  const candidates: number[] = [];
  touched.forEach((on, c) => on && candidates.push(c));

  const step = Math.max(1, candidates.length / MAX_PROBES);
  const votes = new Map<string, { move: Move; weight: number }>();
  const lost: Cell[] = [];
  /** The cell votes for every offset it is found at; a straight line fits many and says little about each. */
  const vote = (cell: Cell, offsets: Iterable<Move>) => {
    const hits: Move[] = [];
    // the content came from there: look back
    for (const m of offsets)
      if (found(after, before, cell, -m.x, -m.y)) hits.push(m);
    for (const move of hits) {
      const key = `${move.x},${move.y}`;
      const v = votes.get(key) ?? { move, weight: 0 };
      v.weight += 1 / hits.length;
      votes.set(key, v);
    }
    return hits.length > 0;
  };
  const strongest = () =>
    [...votes.values()]
      .filter((v) => v.weight >= 0.5)
      .sort((x, y) => y.weight - x.weight)
      .map((v) => v.move);
  for (let n = 0; n < candidates.length; n += step) {
    const cell = cellOf(after, candidates[Math.floor(n)]);
    if (cell && !vote(cell, STRAIGHT)) lost.push(cell);
  }
  // pushed down and a little aside, like the columns of a table that got a new row
  const down = strongest().filter((m) => m.x === 0);
  const aside = down.slice(0, 4).flatMap(({ y }) => {
    const out: Move[] = [];
    for (let x = 1; x <= MAX_ASIDE; x++) out.push({ x, y }, { x: -x, y });
    return out;
  });
  if (aside.length) for (const cell of lost) vote(cell, aside);
  const moves = strongest().slice(0, MAX_OFFSETS);

  const labels = new Uint8Array(changed.length);
  if (!moves.length) {
    for (let p = 0; p < changed.length; p++)
      if (changed[p]) labels[p] = CONTENT;
    return { labels, moves };
  }

  // ── 2. where each offset is proven, from the new place and from the old one ──
  const proofs = new Map<number, number[]>();
  for (const c of candidates) {
    const now = cellOf(after, c);
    const was = cellOf(before, c);
    const by = moves.flatMap((m, k) =>
      (now && found(after, before, now, -m.x, -m.y)) ||
      (was && found(before, after, was, m.x, m.y))
        ? [k]
        : [],
    );
    if (by.length) proofs.set(c, by);
  }
  /** Offsets proven around a cell, the most proven first. */
  const around = (c: number, of: Map<number, number[]>) => {
    const count = new Map<number, number>();
    const cx = c % cols;
    const cy = Math.floor(c / cols);
    for (let dy = -REACH; dy <= REACH; dy++)
      for (let dx = -REACH; dx <= REACH; dx++) {
        if (cx + dx < 0 || cx + dx >= cols) continue;
        for (const k of of.get((cy + dy) * cols + cx + dx) ?? [])
          count.set(k, (count.get(k) ?? 0) + 1);
      }
    return [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  };
  // corners and lines fit several offsets: such a cell goes with the one its neighbours prove
  const settled = new Map<number, number[]>();
  for (const [c, by] of proofs)
    settled.set(c, [around(c, proofs).find(([k]) => by.includes(k))![0]]);
  // the new place and the old one both prove a move: a single cell is a coincidence
  const cells = new Map<number, number>();
  for (const [k] of settled.values()) cells.set(k, (cells.get(k) ?? 0) + 1);
  for (const [c, [k]] of settled) if (cells.get(k)! < 2) settled.delete(c);
  // a page that got longer or shorter by a move has nothing but that move to show at its end
  const grown = after.height - before.height;
  const end = Math.floor(Math.min(after.height, before.height) / CELL);
  const atEnd = moves.flatMap((m, k) =>
    grown && m.x === 0 && Math.abs(m.y - grown) <= 1 ? [k] : [],
  );
  const near = new Map<number, number[]>();
  for (const c of candidates) {
    const all = around(c, settled);
    // one odd match among many that agree is a coincidence
    const offsets = all.filter(([, n]) => n * 8 >= all[0][1]).map(([k]) => k);
    near.set(
      c,
      Math.floor(c / cols) < end
        ? offsets
        : [...new Set([...offsets, ...atEnd])],
    );
  }

  // ── 3. every changed pixel: is what we see now what was there before the move? ──
  const each = (
    fn: (p: number, x: number, y: number, offsets: number[]) => void,
  ) => {
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const p = y * width + x;
        if (changed[p]) fn(p, x, y, near.get(cellAt(x, y))!);
      }
  };
  each((p, x, y, offsets) => {
    const k = offsets.find((o) => {
      const sx = x - moves[o].x;
      const sy = y - moves[o].y;
      return (
        hidden(after, x, y) ||
        hidden(before, sx, sy) ||
        alike(after, p, before, edge(sx, sy))
      );
    });
    labels[p] = k === undefined ? CONTENT : MOVED + k;
  });
  // what was here must have arrived somewhere too, or it was removed
  const gone: number[] = [];
  each((p, x, y, offsets) => {
    if (labels[p] < MOVED || !known(before, x, y)) return;
    const arrived = offsets.some((o) => {
      const tx = x + moves[o].x;
      const ty = y + moves[o].y;
      if (hidden(after, tx, ty)) return true;
      const q = edge(tx, ty);
      // different at its new place: the change is shown there, once
      return labels[q] === CONTENT || alike(before, p, after, q);
    });
    if (!arrived) gone.push(p);
  });
  for (const p of gone) labels[p] = CONTENT;

  // a few matching pixels in the middle of new content are chance, not a move
  const counts = [new Int32Array(cols * rows), new Int32Array(cols * rows)];
  each((p, x, y) => counts[labels[p] === CONTENT ? 0 : 1][cellAt(x, y)]++);
  const drowned = new Set<number>();
  for (const c of candidates) {
    let [content, moved] = [0, 0];
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const cx = (c % cols) + dx;
        const cy = Math.floor(c / cols) + dy;
        if (cx < 0 || cx >= cols || cy < 0 || cy >= rows) continue;
        content += counts[0][cy * cols + cx];
        moved += counts[1][cy * cols + cx];
      }
    if (content > moved * 3) drowned.add(c);
  }
  each((p, x, y) => {
    if (drowned.has(cellAt(x, y))) labels[p] = CONTENT;
  });
  return { labels, moves };
}
