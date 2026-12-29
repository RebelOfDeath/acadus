/** What a page of the `elements` layer has drawn where: colors, edges and empty places. */

import type { Box, RasterLayer, Rasterize } from '../types';
import { decodePng, type PixelImage } from './png';

export const INK_DPI = 120;

/** Alpha below this counts as nothing drawn. */
const FAINT = 24;

function hex(red: number, green: number, blue: number): string {
  return `#${((red << 16) | (green << 8) | blue).toString(16).padStart(6, '0')}`;
}

function channels(color: string): [number, number, number] {
  const value = Number.parseInt(color.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}

function near(a: number, b: number, tolerance: number): boolean {
  return Math.abs(a - b) <= tolerance;
}

export interface Fill {
  /** `#rrggbb`, or `undefined` where nothing is drawn. */
  color?: string;
  y: number;
  height: number;
}

interface Pixels {
  left: number;
  top: number;
  /** Exclusive. */
  right: number;
  bottom: number;
}

export class Ink {
  private readonly perCm: number;

  constructor(
    private readonly image: PixelImage,
    widthCm: number,
  ) {
    this.perCm = image.width / widthCm;
  }

  static async of(
    rasterize: Rasterize,
    page: number,
    widthCm: number,
    layer: RasterLayer = 'elements',
    dpi = INK_DPI,
  ): Promise<Ink | undefined> {
    const image = decodePng(await rasterize({ layer, page, dpi }));
    return image && new Ink(image, widthCm);
  }

  private pixels(box: Box): Pixels {
    const clamp = (value: number, limit: number) => Math.max(0, Math.min(limit, Math.round(value)));
    return {
      left: clamp(box.x * this.perCm, this.image.width),
      top: clamp(box.y * this.perCm, this.image.height),
      right: clamp((box.x + box.width) * this.perCm, this.image.width),
      bottom: clamp((box.y + box.height) * this.perCm, this.image.height),
    };
  }

  private alpha(x: number, y: number): number {
    return this.image.rgba[(y * this.image.width + x) * 4 + 3] ?? 0;
  }

  /** The opaque color at a point, or `undefined` where nothing or something faint is drawn. */
  colorAt(x: number, y: number): string | undefined {
    const at = (Math.floor(y * this.perCm) * this.image.width + Math.floor(x * this.perCm)) * 4;
    const [red = 0, green = 0, blue = 0, alpha = 0] = this.image.rgba.subarray(at, at + 4);
    return alpha >= 250 ? hex(red, green, blue) : undefined;
  }

  /** Whether a pixel shows something in front of a fill of the color `behind`. */
  private isDrawn(x: number, y: number, behind: readonly number[] | undefined): boolean {
    if (this.alpha(x, y) < FAINT) return false;
    if (!behind) return true;
    const at = (y * this.image.width + x) * 4;
    return behind.some((value, channel) => !near(value, this.image.rgba[at + channel] ?? 0, 40));
  }

  /**
   * The smallest box around what is drawn inside `box`, or `undefined` when nothing is. A fill of the color
   * `behind` does not count.
   */
  bounds(box: Box, behind?: string): Box | undefined {
    const fill = behind === undefined ? undefined : channels(behind);
    const { left, top, right, bottom } = this.pixels(box);
    let x0 = right;
    let x1 = left;
    let y0 = bottom;
    let y1 = top;
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        if (!this.isDrawn(x, y, fill)) continue;
        if (x < x0) x0 = x;
        if (x + 1 > x1) x1 = x + 1;
        if (y < y0) y0 = y;
        y1 = y + 1;
      }
    }
    if (x1 <= x0) return undefined;
    return {
      x: x0 / this.perCm,
      y: y0 / this.perCm,
      width: (x1 - x0) / this.perCm,
      height: (y1 - y0) / this.perCm,
    };
  }

  /** The share of `box` that something covers. A square has 1, a disc about 0.8 and a triangle about 0.5. */
  coverage(box: Box, behind?: string): number {
    const fill = behind === undefined ? undefined : channels(behind);
    const { left, top, right, bottom } = this.pixels(box);
    let sum = 0;
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        if (this.isDrawn(x, y, fill)) sum += this.alpha(x, y) / 255;
      }
    }
    return sum / Math.max(1, (right - left) * (bottom - top));
  }

  /** `box` made wider on each side where a drawing runs across its edge and ends within 1 cm. */
  grown(box: Box): Box {
    const area = this.pixels(box);
    const reach = Math.round(this.perCm);
    const isDrawn = (x: number) => {
      if (x < 0 || x >= this.image.width) return false;
      for (let y = area.top; y < area.bottom; y++) if (this.alpha(x, y) >= FAINT) return true;
      return false;
    };
    const steps = (from: number, direction: number) => {
      if (!isDrawn(from - direction)) return 0;
      let count = 0;
      while (count <= reach && isDrawn(from + direction * count)) count++;
      return count > reach ? 0 : count;
    };
    const left = steps(area.left - 1, -1) / this.perCm;
    const right = steps(area.right, 1) / this.perCm;
    return { ...box, x: box.x - left, width: box.width + left + right };
  }

  /**
   * The whole of a fill that reaches beyond the text in front of it, and whether it has a shadow. `x` is a place
   * inside `box` or just beside it where no text stands. `undefined` when nothing is filled there.
   */
  panel(box: Box, x: number): { area: Box; shadow: boolean } | undefined {
    const { top, right, bottom } = this.pixels(box);
    const probe = Math.floor(x * this.perCm);
    const opaque = (px: number, py: number) => this.alpha(px, py) >= 250;
    const rows: number[] = [];
    for (let y = top; y < bottom; y++) if (opaque(probe, y)) rows.push(y);
    if (rows.length < (bottom - top) * 0.3) return undefined;
    const equal = (ax: number, ay: number, bx: number, by: number) => {
      const a = (ay * this.image.width + ax) * 4;
      const b = (by * this.image.width + bx) * 4;
      return [0, 1, 2, 3].every((channel) =>
        near(this.image.rgba[a + channel] ?? 0, this.image.rgba[b + channel] ?? 0, 4),
      );
    };
    const walk = (fromX: number, fromY: number, dx: number, dy: number) => {
      let [px, py] = [fromX, fromY];
      while (
        px + dx >= 0 &&
        px + dx < this.image.width &&
        py + dy >= 0 &&
        py + dy < this.image.height &&
        equal(fromX, fromY, px + dx, py + dy)
      ) {
        px += dx;
        py += dy;
      }
      return dx === 0 ? py : px;
    };
    const middle = rows[rows.length >> 1] ?? top;
    const x0 = walk(probe, middle, -1, 0);
    // The right edge is found from the last place in the row that has the color of the fill.
    let end = Math.min(this.image.width - 1, right + Math.round(this.perCm * 0.05));
    while (end > probe && !equal(probe, middle, end, middle)) end--;
    const x1 = walk(end, middle, 1, 0) + 1;
    const y0 = walk(probe, rows[0] ?? top, 0, -1);
    const y1 = walk(probe, rows.at(-1) ?? bottom - 1, 0, 1) + 1;
    const beside = Math.min(this.image.width - 1, x1 + 1);
    const beyond = this.alpha(beside, middle);
    return {
      area: {
        x: x0 / this.perCm,
        y: y0 / this.perCm,
        width: (x1 - x0) / this.perCm,
        height: (y1 - y0) / this.perCm,
      },
      shadow: beyond >= FAINT,
    };
  }

  /**
   * The colors drawn inside `box`, most frequent first. Pixels on the edge of a letter are mixtures and count only
   * when they are opaque.
   */
  colors(box: Box): { color: string; share: number }[] {
    const { left, top, right, bottom } = this.pixels(box);
    const counts = new Map<number, number>();
    let total = 0;
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const at = (y * this.image.width + x) * 4;
        if ((this.image.rgba[at + 3] ?? 0) < 230) continue;
        const value =
          ((this.image.rgba[at] ?? 0) << 16) |
          ((this.image.rgba[at + 1] ?? 0) << 8) |
          (this.image.rgba[at + 2] ?? 0);
        counts.set(value, (counts.get(value) ?? 0) + 1);
        total++;
      }
    }
    return [...counts]
      .sort((a, b) => b[1] - a[1])
      .map(([value, count]) => ({
        color: `#${value.toString(16).padStart(6, '0')}`,
        share: count / total,
      }));
  }

  /**
   * The fills behind the content of `box` from top to bottom, read along its left and right edges. `undefined` when
   * the edges disagree or the color runs through a gradient. `column` is where to read the left edge.
   */
  fills(box: Box, column?: number): { fills: Fill[]; radius: number } | undefined {
    const { left, top, right, bottom } = this.pixels(box);
    const inset =
      column === undefined
        ? 2
        : Math.max(2, Math.min((right - left) >> 2, Math.floor(column * this.perCm) - left));
    if (right - left < 8 || bottom - top < 4) return undefined;
    const pixel = (x: number, y: number) => {
      const at = (y * this.image.width + x) * 4;
      return [0, 1, 2, 3].map((channel) => this.image.rgba[at + channel] ?? 0) as [
        number,
        number,
        number,
        number,
      ];
    };
    const same = (a: readonly number[], b: readonly number[]) =>
      (a[3]! < FAINT && b[3]! < FAINT) || a.every((value, i) => near(value, b[i]!, 4));
    const runs: { color: [number, number, number, number]; from: number; to: number }[] = [];
    for (let y = top; y < bottom; y++) {
      const color = pixel(left + inset, y);
      const last = runs.at(-1);
      if (last && same(last.color, color)) last.to = y + 1;
      else runs.push({ color, from: y, to: y + 1 });
    }
    // Rounded corners, shadows and the mixed row between two fills are short.
    const long = runs.filter(({ from, to }) => to - from >= 4);
    const covered = long.reduce((sum, { from, to }) => sum + to - from, 0);
    if (long.length === 0 || long.length > 3 || covered < (bottom - top) * 0.75) return undefined;
    const merged: typeof long = [];
    for (const run of long) {
      const last = merged.at(-1);
      if (last && same(last.color, run.color)) last.to = run.to;
      else merged.push({ ...run });
    }
    for (const { color, from, to } of merged) {
      const middle = (from + to) >> 1;
      if (!same(color, pixel(right - 1 - inset, middle))) return undefined;
      if (color[3] >= FAINT && color[3] < 250) return undefined;
    }
    let radius = 0;
    const first = merged.find(({ color }) => color[3] >= 250);
    if (first) {
      while (
        radius < (right - left) / 4 &&
        this.alpha(left + radius, Math.max(top, first.from - 1)) < 128
      )
        radius++;
      // The first row can be a mixture although the corner is square.
      if (this.alpha(left, Math.min(bottom - 1, first.from + 1)) >= 128) radius = 0;
    }
    const fills = merged.map(({ color, from, to }, index) => {
      const start = index === 0 ? top : from;
      const stop = index === merged.length - 1 ? bottom : (merged[index + 1]?.from ?? to);
      const [red, green, blue, alpha] = color;
      return {
        ...(alpha >= 250
          ? {
              color: hex(red, green, blue),
            }
          : {}),
        y: start / this.perCm,
        height: (stop - start) / this.perCm,
      };
    });
    // The second row of a corner is cut by less than the radius, which follows from the equation of a circle.
    const corner = radius === 0 ? 0 : (2 * radius + 3 + Math.sqrt(12 * radius)) / 2;
    return { fills, radius: corner / this.perCm };
  }

  /** Whether both pages show the same inside `box`. */
  same(other: Ink, box: Box): boolean {
    const { left, top, right, bottom } = this.pixels(box);
    const a = this.image;
    const b = other.image;
    if (a.width !== b.width || a.height !== b.height) return false;
    let different = 0;
    for (let y = top; y < bottom; y++) {
      const end = (y * a.width + right) * 4;
      for (let at = (y * a.width + left) * 4; at < end; at++) {
        if (!near(a.rgba[at] ?? 0, b.rgba[at] ?? 0, 24)) different++;
      }
    }
    return different <= 4;
  }

  /** Whether everything drawn inside `box` is drawn on the other page too, which can have more. */
  isIn(other: Ink, box: Box): boolean {
    const { left, top, right, bottom } = this.pixels(box);
    let drawn = 0;
    let found = 0;
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const at = (y * this.image.width + x) * 4;
        if ((this.image.rgba[at + 3] ?? 0) < 200) continue;
        drawn++;
        const equal = [0, 1, 2].every((channel) =>
          near(this.image.rgba[at + channel] ?? 0, other.image.rgba[at + channel] ?? 0, 60),
        );
        if (equal && other.alpha(x, y) >= 200) found++;
      }
    }
    return drawn > 0 && found >= drawn * 0.95;
  }

  /**
   * Boxes around what is drawn outside all of `covered`. Neighbors closer than 3 mm are one box. With `within`, only
   * what stands in that part of a fill.
   */
  outside(covered: readonly Box[], within?: { area: Box; behind: string }): Box[] {
    const part = within && this.pixels(within.area);
    const fill = within && channels(within.behind);
    const { width, height } = this.image;
    const cell = Math.max(2, Math.round(this.perCm * 0.15));
    const columns = Math.ceil(width / cell);
    const rows = Math.ceil(height / cell);
    const margin = within ? 0.03 : 0.12;
    const areas = covered.map((box) =>
      this.pixels({
        x: box.x - margin,
        y: box.y - margin,
        width: box.width + 2 * margin,
        height: box.height + 2 * margin,
      }),
    );
    const filled = new Uint8Array(columns * rows);
    for (let y = 0; y < height; y++) {
      const here = areas.filter(({ top, bottom }) => y >= top && y < bottom);
      for (let x = 0; x < width; x++) {
        if (part && (x < part.left || x >= part.right || y < part.top || y >= part.bottom))
          continue;
        if (this.alpha(x, y) < 64 || !this.isDrawn(x, y, fill)) continue;
        if (here.some(({ left, right }) => x >= left && x < right)) continue;
        filled[Math.floor(y / cell) * columns + Math.floor(x / cell)] = 1;
      }
    }
    const boxes: Box[] = [];
    for (let start = 0; start < filled.length; start++) {
      if (filled[start] !== 1) continue;
      let [x0, x1, y0, y1] = [columns, 0, rows, 0];
      const queue = [start];
      filled[start] = 2;
      for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
        const x = at % columns;
        const y = Math.floor(at / columns);
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x + 1);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y + 1);
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const next = (y + dy) * columns + x + dx;
            if (x + dx < 0 || x + dx >= columns || filled[next] !== 1) continue;
            filled[next] = 2;
            queue.push(next);
          }
        }
      }
      const found = this.bounds(
        {
          x: (x0 * cell) / this.perCm,
          y: (y0 * cell) / this.perCm,
          width: ((x1 - x0) * cell) / this.perCm,
          height: ((y1 - y0) * cell) / this.perCm,
        },
        within?.behind,
      );
      // A stray pixel is the edge of something that is covered.
      if (found && found.width * found.height > 0.004) boxes.push(found);
    }
    return boxes;
  }
}
