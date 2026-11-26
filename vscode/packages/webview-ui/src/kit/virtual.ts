export interface VisibleRange {
  /** First row to render. */
  readonly start: number;
  /** One past the last row to render. */
  readonly end: number;
}

/**
 * The rows to render for a scroll position: those in view plus `overscan` rows on each side. With a viewport
 * of 0 height (not laid out yet, or a test DOM) a first screenful of `fallbackRows` is rendered.
 */
export function visibleRange(options: {
  count: number;
  rowHeight: number;
  scrollTop: number;
  viewportHeight: number;
  overscan?: number;
  fallbackRows?: number;
}): VisibleRange {
  const { count, rowHeight, scrollTop, viewportHeight } = options;
  const overscan = options.overscan ?? 6;
  if (count <= 0) return { start: 0, end: 0 };
  if (viewportHeight <= 0) return { start: 0, end: Math.min(count, options.fallbackRows ?? 40) };
  const first = Math.floor(Math.max(0, scrollTop) / rowHeight);
  const last = Math.ceil((Math.max(0, scrollTop) + viewportHeight) / rowHeight);
  return {
    start: Math.max(0, first - overscan),
    end: Math.min(count, last + overscan),
  };
}

/** The scroll position that brings row `index` into view with the least movement, or `undefined` if it is. */
export function scrollToReveal(options: {
  index: number;
  rowHeight: number;
  scrollTop: number;
  viewportHeight: number;
  /** Height of a sticky header that covers the top of the viewport. */
  stickyTop?: number;
}): number | undefined {
  const { index, rowHeight, scrollTop, viewportHeight } = options;
  const sticky = options.stickyTop ?? 0;
  const top = index * rowHeight;
  const bottom = top + rowHeight;
  if (top < scrollTop) return top;
  if (bottom > scrollTop + viewportHeight - sticky) return bottom - viewportHeight + sticky;
  return undefined;
}
