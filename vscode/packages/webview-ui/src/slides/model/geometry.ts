import type { Box } from '../engine';

/** Boxes and guides of a slide, in cm with y going down. */
export interface Point {
  x: number;
  y: number;
}

export type Corner = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

export interface Guide {
  axis: 'x' | 'y';
  at: number;
  from: number;
  to: number;
}

export interface Snapped {
  dx: number;
  dy: number;
  guides: Guide[];
}

export const right = (box: Box): number => box.x + box.width;
export const bottom = (box: Box): number => box.y + box.height;

export function union(boxes: readonly Box[]): Box | undefined {
  if (boxes.length === 0) return undefined;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map(right)) - x,
    height: Math.max(...boxes.map(bottom)) - y,
  };
}

export const intersects = (a: Box, b: Box): boolean =>
  a.x < right(b) && b.x < right(a) && a.y < bottom(b) && b.y < bottom(a);

export const contains = (box: Box, p: Point): boolean =>
  p.x >= box.x && p.x <= right(box) && p.y >= box.y && p.y <= bottom(box);

export const fromPoints = (a: Point, b: Point): Box => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x),
  height: Math.abs(a.y - b.y),
});

export const moved = (box: Box, dx: number, dy: number): Box => ({
  ...box,
  x: box.x + dx,
  y: box.y + dy,
});

export const round = (value: number, digits = 2): number => {
  const rounded = Number(value.toFixed(digits));
  return Object.is(rounded, -0) ? 0 : rounded;
};

const lines = (box: Box, axis: 'x' | 'y'): number[] =>
  axis === 'x'
    ? [box.x, box.x + box.width / 2, right(box)]
    : [box.y, box.y + box.height / 2, bottom(box)];

/**
 * The move that brings `box` into line with the edges and the middle of the slide and of the other elements, when it
 * is within `tolerance`. `only` limits it to the edges that a resize moves.
 */
export function snap(
  box: Box,
  others: readonly Box[],
  slide: { width: number; height: number },
  tolerance: number,
  only?: { x?: 'start' | 'end'; y?: 'start' | 'end' },
): Snapped {
  const targets: Box[] = [{ x: 0, y: 0, ...slide }, ...others];
  const best = (axis: 'x' | 'y') => {
    let mine = lines(box, axis);
    const limit = only?.[axis];
    if (only) mine = limit === undefined ? [] : [limit === 'start' ? mine[0]! : mine[2]!];
    let delta: number | undefined;
    for (const target of targets)
      for (const line of lines(target, axis))
        for (const own of mine) {
          const d = line - own;
          if (Math.abs(d) <= tolerance && (delta === undefined || Math.abs(d) < Math.abs(delta)))
            delta = d;
        }
    return delta;
  };
  const dx = best('x') ?? 0;
  const dy = best('y') ?? 0;
  const at: Box = only
    ? {
        x: box.x + (only.x === 'start' ? dx : 0),
        y: box.y + (only.y === 'start' ? dy : 0),
        width: box.width + (only.x === 'start' ? -dx : only.x === 'end' ? dx : 0),
        height: box.height + (only.y === 'start' ? -dy : only.y === 'end' ? dy : 0),
      }
    : moved(box, dx, dy);
  const guides: Guide[] = [];
  for (const axis of ['x', 'y'] as const) {
    if (only && !only[axis]) continue;
    const own = lines(at, axis);
    const seen = new Map<number, Guide>();
    for (const target of targets)
      for (const line of lines(target, axis)) {
        if (!own.some((o) => Math.abs(o - line) < 0.004)) continue;
        const cross =
          axis === 'x'
            ? { from: Math.min(at.y, target.y), to: Math.max(bottom(at), bottom(target)) }
            : { from: Math.min(at.x, target.x), to: Math.max(right(at), right(target)) };
        const key = Math.round(line * 100);
        const known = seen.get(key);
        if (known) {
          known.from = Math.min(known.from, cross.from);
          known.to = Math.max(known.to, cross.to);
        } else seen.set(key, { axis, at: line, ...cross });
      }
    guides.push(...seen.values());
  }
  return { dx, dy, guides };
}

/** The box after its handle was dragged by `dx`, `dy`. `ratio` keeps width and height in proportion. */
export function resized(box: Box, corner: Corner, dx: number, dy: number, ratio?: number): Box {
  const min = 0.3;
  const west = corner.includes('w');
  const north = corner.startsWith('n');
  let width = box.width;
  let height = box.height;
  if (corner.includes('e')) width += dx;
  if (west) width -= dx;
  if (corner.startsWith('s')) height += dy;
  if (north) height -= dy;
  width = Math.max(min, width);
  height = Math.max(min, height);
  if (ratio) {
    if (corner === 'n' || corner === 's') width = height * ratio;
    else if (corner === 'e' || corner === 'w') height = width / ratio;
    else if (width / box.width > height / box.height) height = width / ratio;
    else width = height * ratio;
  }
  return {
    x: west ? right(box) - width : box.x,
    y: north ? bottom(box) - height : box.y,
    width,
    height,
  };
}

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

/** Where each box goes. One box alone is aligned with the slide. */
export function aligned(
  boxes: readonly Box[],
  mode: AlignMode,
  slide: { width: number; height: number },
): Point[] {
  const frame = boxes.length === 1 ? { x: 0, y: 0, ...slide } : union(boxes)!;
  return boxes.map((box) => {
    switch (mode) {
      case 'left':
        return { x: frame.x, y: box.y };
      case 'center':
        return { x: frame.x + (frame.width - box.width) / 2, y: box.y };
      case 'right':
        return { x: right(frame) - box.width, y: box.y };
      case 'top':
        return { x: box.x, y: frame.y };
      case 'middle':
        return { x: box.x, y: frame.y + (frame.height - box.height) / 2 };
      case 'bottom':
        return { x: box.x, y: bottom(frame) - box.height };
    }
  });
}

/** Equal gaps between the boxes. The first and the last stay. */
export function distributed(boxes: readonly Box[], axis: 'x' | 'y'): Point[] {
  const size = axis === 'x' ? 'width' : 'height';
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[a]![axis] - boxes[b]![axis]);
  const first = boxes[order[0]!]!;
  const last = boxes[order.at(-1)!]!;
  const free =
    last[axis] + last[size] - first[axis] - boxes.reduce((sum, box) => sum + box[size], 0);
  const gap = free / Math.max(1, boxes.length - 1);
  const result = boxes.map(({ x, y }) => ({ x, y }));
  let at = first[axis];
  for (const i of order) {
    result[i]![axis] = at;
    at += boxes[i]![size] + gap;
  }
  return result;
}
