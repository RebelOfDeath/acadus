import { describe, expect, it } from 'vitest';
import {
  CSS_UNITS,
  GAP,
  MAX_ZOOM,
  MIN_ZOOM,
  PAD,
  anchorAt,
  columnHeight,
  computeScale,
  indexAt,
  layoutPages,
  scrollTopFor,
  stepZoom,
  visibleRange,
  zoomLabel,
} from '../../src/pdf/model/layout';

const letter = { wPt: 612, hPt: 792 };
const pages = (n: number, size = letter) => Array.from({ length: n }, () => size);

describe('layoutPages', () => {
  it('stacks pages with the padding on top and a gap between them', () => {
    const p = layoutPages(pages(3), 1);
    expect(p[0]?.top).toBe(PAD);
    expect(p[1]?.top).toBe(PAD + 792 + GAP);
    expect(p[2]?.top).toBe(PAD + 2 * (792 + GAP));
    expect(columnHeight(p)).toBe(PAD + 3 * 792 + 2 * GAP + PAD);
  });

  it('scales page boxes with the css scale and keeps mixed page sizes', () => {
    const p = layoutPages([letter, { wPt: 300, hPt: 400 }], 2);
    expect(p[0]).toMatchObject({ width: 1224, height: 1584 });
    expect(p[1]).toMatchObject({ width: 600, height: 800 });
  });

  it('is empty for no pages', () => {
    expect(layoutPages([], 1)).toEqual([]);
    expect(columnHeight([])).toBe(0);
  });
});

describe('virtualisation window', () => {
  const placed = layoutPages(pages(100), 1);

  it('finds the page under a y coordinate by binary search', () => {
    expect(indexAt(placed, 0)).toBe(0);
    expect(indexAt(placed, PAD + 792 + GAP)).toBe(1);
    expect(indexAt(placed, PAD + 792 + GAP - 1)).toBe(0);
    expect(indexAt(placed, 1e9)).toBe(99);
    expect(indexAt([], 10)).toBe(0);
  });

  it('returns the pages that intersect the viewport and the margin', () => {
    const [first, last] = visibleRange(placed, 0, 900, 0);
    expect(first).toBe(0);
    expect(last).toBe(1);
    const [f2, l2] = visibleRange(placed, 50 * 800, 800, 800);
    expect(f2).toBeLessThanOrEqual(l2);
    expect(l2 - f2).toBeLessThan(6);
  });

  it('skips a first page that ends above the window', () => {
    const [first] = visibleRange(placed, 900, 800, 0);
    expect(first).toBe(1);
  });

  it('never renders more than a window of a 5000 page document', () => {
    const big = layoutPages(pages(5000), 1);
    const [a, b] = visibleRange(big, 2_000_000, 900, 900);
    expect(b - a).toBeLessThan(8);
  });

  it('has an empty window for no pages', () => {
    expect(visibleRange([], 0, 800, 800)).toEqual([0, -1]);
  });
});

describe('anchors', () => {
  const placed = layoutPages(pages(10), 1);

  it('round trips an anchor through a scrollTop', () => {
    const a = anchorAt(placed, 3000, 800, 0);
    const top = scrollTopFor(placed, a, 800, 0);
    expect(top).toBeCloseTo(3000, 6);
  });

  it('keeps the centre anchor across a zoom change', () => {
    const before = anchorAt(placed, 3000, 800, 0.5);
    const bigger = layoutPages(pages(10), 2);
    const top = scrollTopFor(bigger, before, 800, 0.5);
    const after = anchorAt(bigger, top, 800, 0.5);
    expect(after.index).toBe(before.index);
    expect(after.fraction).toBeCloseTo(before.fraction, 6);
  });

  it('clamps an anchor past the last page and a negative scrollTop', () => {
    expect(scrollTopFor(placed, { index: 99, fraction: 0 }, 800, 0)).toBe(placed[9]?.top);
    expect(scrollTopFor(placed, { index: 0, fraction: 0 }, 800, 0.5)).toBe(0);
    expect(scrollTopFor([], { index: 0, fraction: 0 }, 800, 0)).toBe(0);
  });
});

describe('zoom', () => {
  it('fits the width of the widest page minus the padding', () => {
    const s = computeScale('width', [letter, { wPt: 1000, hPt: 200 }], 1016, 700, 0);
    expect(s).toBeCloseTo(1000 / (1000 * CSS_UNITS), 6);
  });

  it('fits the page height when that is the limit', () => {
    const s = computeScale('page', [letter], 5000, 816, 0);
    expect(s).toBeCloseTo((816 - 2 * PAD) / (792 * CSS_UNITS), 6);
  });

  it('clamps the fit scale and explicit scales to 25 through 400 percent', () => {
    expect(computeScale('width', [letter], 20, 700, 0)).toBe(MIN_ZOOM);
    expect(computeScale('width', [{ wPt: 10, hPt: 10 }], 5000, 700, 0)).toBe(MAX_ZOOM);
    expect(computeScale(9, [letter], 800, 600, 0)).toBe(MAX_ZOOM);
    expect(computeScale(0.01, [letter], 800, 600, 0)).toBe(MIN_ZOOM);
  });

  it('answers 1 when there are no pages yet', () => {
    expect(computeScale('width', [], 800, 600, 0)).toBe(1);
  });

  it('steps by 10 percent: five clicks from 100 percent read 150 percent', () => {
    let s = 1;
    for (let i = 0; i < 5; i++) s = stepZoom(s, 1);
    expect(zoomLabel(s)).toBe('150%');
  });

  it('stops at 25 percent when stepping down and at 400 percent when stepping up', () => {
    let s = 1;
    for (let i = 0; i < 20; i++) s = stepZoom(s, -1);
    expect(zoomLabel(s)).toBe('25%');
    for (let i = 0; i < 50; i++) s = stepZoom(s, 1);
    expect(zoomLabel(s)).toBe('400%');
  });

  it('does not accumulate floating point error over many steps', () => {
    let s = 0.25;
    for (let i = 0; i < 15; i++) s = stepZoom(s, 1);
    expect(s).toBe(1.75);
  });
});
