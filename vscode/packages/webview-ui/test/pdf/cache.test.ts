import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CACHE_BYTES,
  MAX_CANVAS_PIXELS,
  canvasBytes,
  outputScale,
  planEviction,
} from '../../src/pdf/model/cache';

const MB = 1024 * 1024;

describe('page cache budget', () => {
  it('uses 96 MB by default (decision L18)', () => {
    expect(DEFAULT_CACHE_BYTES).toBe(96 * MB);
  });

  it('releases nothing while the total fits', () => {
    const entries = [0, 1, 2].map((index) => ({ index, bytes: 30 * MB, distance: index * 100 }));
    expect(planEviction(entries, 0, 0, 96 * MB)).toEqual([]);
  });

  it('releases the farthest pages first until the total fits', () => {
    const entries = Array.from({ length: 10 }, (_, index) => ({
      index,
      bytes: 20 * MB,
      distance: Math.abs(index - 5) * 1000,
    }));
    const out = planEviction(entries, 4, 6, 96 * MB);
    // 200 MB held, budget 96 MB: six pages must go (200 - 6 * 20 = 80).
    expect(out).toHaveLength(6);
    expect(out[0]).toBe(0);
    expect(out.slice(1, 3).sort()).toEqual([1, 9]);
    for (const i of out) expect([4, 5, 6]).not.toContain(i);
  });

  it('never releases pages in the render window, even over budget', () => {
    const entries = [3, 4, 5].map((index) => ({ index, bytes: 80 * MB, distance: 0 }));
    expect(planEviction(entries, 3, 5, 96 * MB)).toEqual([]);
  });

  it('ignores entries without a canvas', () => {
    const entries = [
      { index: 0, bytes: 0, distance: 9999 },
      { index: 1, bytes: 120 * MB, distance: 10 },
    ];
    expect(planEviction(entries, 5, 6, 96 * MB)).toEqual([1]);
  });

  it('counts four bytes per pixel', () => {
    expect(canvasBytes(1224, 1584)).toBe(1224 * 1584 * 4);
  });

  it('keeps the device pixel ratio for normal pages and shrinks canvases past the pixel cap', () => {
    expect(outputScale(816, 1056, 2)).toBe(2);
    const s = outputScale(8000, 8000, 2);
    expect(8000 * s * 8000 * s).toBeLessThanOrEqual(MAX_CANVAS_PIXELS + 1);
    expect(s).toBeLessThan(2);
  });

  it('falls back to a ratio of 1 for a broken device pixel ratio', () => {
    expect(outputScale(816, 1056, 0)).toBe(1);
    expect(outputScale(816, 1056, Number.NaN)).toBe(1);
  });
});
