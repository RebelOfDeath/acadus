import { describe, expect, it } from 'vitest';
import { aligned, distributed, resized, snap } from '../../src/slides/model/geometry';
import { match } from '../../src/slides/model/match';

const slide = { width: 16, height: 9 };
const box = (x: number, y: number, width = 2, height = 1) => ({ x, y, width, height });

describe('snapping', () => {
  it('finds the middle of the slide', () => {
    const { dx, dy, guides } = snap(box(6.9, 2), [], slide, 0.15);
    expect(dx).toBeCloseTo(0.1);
    expect(dy).toBe(0);
    expect(guides).toMatchObject([{ axis: 'x', at: 8, from: 0, to: 9 }]);
  });

  it('finds the edges of another element and draws one line for both', () => {
    const { dx, dy, guides } = snap(box(3.05, 5), [box(3, 1)], slide, 0.1);
    expect([dx, dy]).toEqual([expect.closeTo(-0.05), 0]);
    expect(guides).toHaveLength(3);
    expect(guides[0]).toMatchObject({ axis: 'x', from: 1, to: 6 });
  });

  it('moves only the edge that a resize drags', () => {
    const { dx, dy } = snap(box(1, 1, 6.95, 1), [], slide, 0.1, { x: 'end' });
    expect(dx).toBeCloseTo(0.05);
    expect(dy).toBe(0);
  });

  it('leaves a far box alone', () => {
    expect(snap(box(2.4, 2.4), [], slide, 0.1)).toEqual({ dx: 0, dy: 0, guides: [] });
  });
});

describe('resizing and aligning', () => {
  it('keeps the opposite corner', () => {
    expect(resized(box(2, 2), 'nw', -1, -0.5)).toEqual(box(1, 1.5, 3, 1.5));
    expect(resized(box(2, 2), 'se', -9, 0).width).toBe(0.3);
  });

  it('keeps the proportions of a picture', () => {
    expect(resized(box(2, 2), 'e', 2, 0, 2)).toEqual(box(2, 2, 4, 2));
    expect(resized(box(2, 2), 'nw', -2, 0, 2)).toEqual(box(0, 1, 4, 2));
  });

  it('aligns one element with the slide and several with each other', () => {
    expect(aligned([box(1, 1)], 'center', slide)).toEqual([{ x: 7, y: 1 }]);
    expect(aligned([box(1, 1), box(5, 3, 4)], 'right', slide)).toEqual([
      { x: 7, y: 1 },
      { x: 5, y: 3 },
    ]);
  });

  it('makes the gaps equal in the order on the slide', () => {
    expect(distributed([box(10, 0), box(0, 0), box(3, 0)], 'x').map((p) => p.x)).toEqual([
      10, 0, 5,
    ]);
  });
});

describe('matching slides and elements across an edit', () => {
  it('follows a move, an insertion and a change', () => {
    expect(match(['a', 'b', 'c'], ['b', 'a', 'c'])).toEqual([1, 0, 2]);
    expect(match(['a', 'b'], ['a', 'x', 'b'])).toEqual([0, undefined, 1]);
    expect(match(['a', 'b', 'c'], ['a', 'B', 'c'])).toEqual([0, 1, 2]);
    expect(match(['a', 'a'], ['a', 'a', 'a'])).toEqual([0, 1, undefined]);
    expect(match([], ['a'])).toEqual([undefined]);
  });
});
