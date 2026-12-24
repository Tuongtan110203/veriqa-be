import { PNG } from 'pngjs';
import {
  compareImages,
  overlayDiff,
  type Region,
} from '../src/modules/visual/image';
import { describeMove } from '../src/modules/visual/moves';

/** No database: what the pixel comparison says about a page that changed, or was only pushed. */

const W = 640;
const H = 480;
type Rgb = [number, number, number];

class Page {
  readonly img: PNG;
  constructor(
    readonly width = W,
    readonly height = H,
  ) {
    this.img = new PNG({ width, height });
    this.img.data.fill(255);
  }
  box(x: number, y: number, w: number, h: number, c: Rgb = [0, 0, 0]) {
    for (let j = Math.max(0, y); j < Math.min(this.height, y + h); j++)
      for (let i = x; i < Math.min(this.width, x + w); i++)
        this.img.data.set([...c, 255], (j * this.width + i) * 4);
    return this;
  }
  /** Something like a line of text: strokes that differ per seed, 12 px high. */
  text(seed: number, x: number, y: number, letters = 20) {
    let s = seed * 7919 + 13;
    const next = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let l = 0; l < letters; l++)
      for (let n = 0; n < 3; n++) {
        const [dx, dy] = [Math.floor(next() * 6), Math.floor(next() * 9)];
        if (next() < 0.5) this.box(x + l * 9 + dx, y, 2, 12);
        else this.box(x + l * 9, y + dy, 7, 2);
      }
    return this;
  }
  png() {
    return PNG.sync.write(this.img, { filterType: 0 });
  }
}

/** A form: heading, two lines and a button, `by` pixels further down. */
const form = (by = 0, colour: Rgb = [80, 70, 230], page = new Page()) =>
  page
    .text(1, 60, 60 + by)
    .text(2, 60, 100 + by)
    .text(3, 60, 140 + by)
    .box(60, 200 + by, 200, 40, colour)
    .text(4, 60, 280 + by);

const of = (r: Region[], change: Region['change']) =>
  r.filter((x) => x.change === change);
const px = (r: Region) => ({
  top: (r.y / 100) * H,
  bottom: ((r.y + r.h) / 100) * H,
});

describe('Visual comparison: moved or changed', () => {
  it('calls a pushed layout one move and says how far', () => {
    for (const by of [3, 20, 90]) {
      const { regions } = compareImages(form().png(), form(by).png(), []);
      expect(of(regions, 'content')).toEqual([]);
      expect(regions.map((r) => r.move)).toEqual([{ x: 0, y: by }]);
    }
    const back = compareImages(form(20).png(), form().png(), []);
    expect(back.regions.map((r) => r.move)).toEqual([{ x: 0, y: -20 }]);
  });

  it('sees a move to the side', () => {
    const { regions } = compareImages(
      new Page().text(5, 60, 60).png(),
      new Page().text(5, 100, 60).png(),
      [],
    );
    expect(regions).toHaveLength(1);
    expect(regions[0]).toMatchObject({
      change: 'moved',
      move: { x: 40, y: 0 },
    });
  });

  it('keeps a real change apart from the push, and paints them differently', () => {
    const after = form(20, [220, 38, 38]).png();
    const { regions, diff } = compareImages(form().png(), after, []);
    const [button, ...others] = of(regions, 'content');
    expect(others).toEqual([]);
    // the button at its new place (220–260), give or take a cell
    expect(px(button).top).toBeGreaterThanOrEqual(192);
    expect(px(button).bottom).toBeLessThanOrEqual(288);
    expect(button.move).toBeNull();
    expect(of(regions, 'moved').map((r) => r.move)).toContainEqual({
      x: 0,
      y: 20,
    });

    const mask = PNG.sync.read(diff!);
    const at = (x: number, y: number) => [
      ...mask.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4),
    ];
    expect(at(160, 240)).toEqual([239, 68, 68, 255]); // the red button
    expect(at(160, 205)).toEqual([245, 158, 11, 255]); // where it was: only vacated
    expect(at(600, 20)[3]).toBe(0); // untouched
    // on its own the mask is hard to read: the bug report gets it over the page
    const picture = PNG.sync.read(overlayDiff(after, diff!));
    expect(picture.data[(20 * W + 600) * 4 + 3]).toBe(255);
  });

  it('finds a changed word inside content that was pushed', () => {
    const before = form().text(8, 300, 100, 3).png();
    const after = form(20).text(9, 300, 120, 3).png();
    const content = of(compareImages(before, after, []).regions, 'content');
    expect(content).toHaveLength(1);
    expect(content[0].x).toBeGreaterThan(40);
  });

  it('does not take new, removed or replaced content for a move', () => {
    const base = () => new Page().text(1, 60, 60).text(2, 60, 200);
    const other = {
      added: base().text(7, 60, 120),
      removed: new Page().text(1, 60, 60),
      replaced: new Page().text(1, 60, 60).text(9, 60, 200),
      // the same icon as one that is still where it was
      copied: base().text(1, 60, 130),
    };
    for (const [name, page] of Object.entries(other)) {
      const { regions } = compareImages(base().png(), page.png(), []);
      expect([name, regions.map((r) => r.change)]).toEqual([name, ['content']]);
    }
  });

  it('reports a banner on top as new, the page below as moved, a longer page as neither', () => {
    const before = form().png();
    const page = new Page(W, H + 40).box(0, 0, W, 40, [253, 230, 138]);
    const { regions } = compareImages(
      before,
      form(40, undefined, page).png(),
      [],
    );
    const content = of(regions, 'content');
    expect(content).toHaveLength(1);
    expect(content[0].y).toBe(0);
    expect(content[0].h).toBeLessThan(15);
    const moved = of(regions, 'moved');
    expect(moved.length).toBeGreaterThan(0);
    for (const r of moved) expect(r.move).toEqual({ x: 0, y: 40 });
  });

  it('leaves ignored areas out of it', () => {
    const mask = { x: 0, y: 0, w: 100, h: 50 };
    const { regions } = compareImages(
      form().png(),
      form(20, [220, 38, 38]).png(),
      [mask],
    );
    expect(regions.length).toBeGreaterThan(0);
    for (const r of regions) expect(r.y).toBeGreaterThanOrEqual(48);
    expect(
      compareImages(form().png(), form(20).png(), [
        { x: 0, y: 0, w: 100, h: 100 },
      ]),
    ).toMatchObject({ ratio: 0, diff: null, regions: [] });
  });

  it('finds nothing in two identical pages', () => {
    expect(compareImages(form().png(), form().png(), [])).toMatchObject({
      ratio: 0,
      diff: null,
      regions: [],
    });
  });

  it('puts a move into words', () => {
    expect(describeMove({ x: 0, y: 16 })).toBe('16 px down');
    expect(describeMove({ x: -6, y: -35 })).toBe('6 px left and 35 px up');
  });
});
