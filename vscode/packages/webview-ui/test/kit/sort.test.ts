import { describe, expect, it } from 'vitest';
import { compareValues, nextSort, sortRows } from '../../src/kit/sort';
import { scrollToReveal, visibleRange } from '../../src/kit/virtual';

describe('sorting', () => {
  it('cycles ascending, descending, unsorted, and restarts on another column', () => {
    const a = nextSort(undefined, 'x');
    expect(a).toEqual({ column: 'x', direction: 'ascending' });
    const b = nextSort(a, 'x');
    expect(b).toEqual({ column: 'x', direction: 'descending' });
    expect(nextSort(b, 'x')).toBeUndefined();
    expect(nextSort(b, 'y')).toEqual({ column: 'y', direction: 'ascending' });
  });

  it('compares numbers as numbers and text with digits in order', () => {
    expect(compareValues(2, 10, 'ascending')).toBeLessThan(0);
    expect(compareValues('run 2', 'run 10', 'ascending')).toBeLessThan(0);
    expect(compareValues('b', 'A', 'ascending')).toBeGreaterThan(0);
    expect(compareValues(1, 2, 'descending')).toBeGreaterThan(0);
  });

  it('puts blank values last in both directions', () => {
    for (const direction of ['ascending', 'descending'] as const) {
      expect(compareValues(null, 5, direction)).toBeGreaterThan(0);
      expect(compareValues(5, undefined, direction)).toBeLessThan(0);
      expect(compareValues('', 'x', direction)).toBeGreaterThan(0);
      expect(compareValues(null, undefined, direction)).toBe(0);
    }
  });

  it('sorts a copy, keeps the original order for equal values and leaves unsorted rows alone', () => {
    const rows = [
      { id: 1, n: 3 },
      { id: 2, n: 1 },
      { id: 3, n: 3 },
      { id: 4, n: null },
    ];
    const value = (row: (typeof rows)[number]) => row.n;
    expect(sortRows(rows, { column: 'n', direction: 'ascending' }, value).map((r) => r.id)).toEqual(
      [2, 1, 3, 4],
    );
    expect(
      sortRows(rows, { column: 'n', direction: 'descending' }, value).map((r) => r.id),
    ).toEqual([1, 3, 2, 4]);
    expect(sortRows(rows, undefined, value)).toEqual(rows);
    expect(sortRows(rows, undefined, value)).not.toBe(rows);
  });
});

describe('virtual window', () => {
  it('renders the rows in view plus an overscan', () => {
    const range = visibleRange({
      count: 1000,
      rowHeight: 24,
      scrollTop: 2400,
      viewportHeight: 240,
      overscan: 5,
    });
    expect(range).toEqual({ start: 95, end: 115 });
  });

  it('clamps at both ends of the list', () => {
    expect(
      visibleRange({ count: 10, rowHeight: 24, scrollTop: 0, viewportHeight: 240, overscan: 6 }),
    ).toEqual({ start: 0, end: 10 });
    expect(
      visibleRange({
        count: 1000,
        rowHeight: 24,
        scrollTop: 24000,
        viewportHeight: 240,
        overscan: 6,
      }).end,
    ).toBe(1000);
  });

  it('renders a first screenful when the viewport has no size yet, and nothing for no rows', () => {
    expect(
      visibleRange({
        count: 1000,
        rowHeight: 24,
        scrollTop: 0,
        viewportHeight: 0,
        fallbackRows: 30,
      }),
    ).toEqual({ start: 0, end: 30 });
    expect(visibleRange({ count: 0, rowHeight: 24, scrollTop: 0, viewportHeight: 240 })).toEqual({
      start: 0,
      end: 0,
    });
  });

  it('scrolls the least distance to reveal a row, and not at all when it is visible', () => {
    const base = { rowHeight: 24, viewportHeight: 240, stickyTop: 22 };
    expect(scrollToReveal({ ...base, index: 5, scrollTop: 0 })).toBeUndefined();
    expect(scrollToReveal({ ...base, index: 20, scrollTop: 0 })).toBe(20 * 24 + 24 - 240 + 22);
    expect(scrollToReveal({ ...base, index: 2, scrollTop: 480 })).toBe(48);
  });
});
