import type { ZoomMode } from '../protocol';

/** Page layout math of the viewer: pure functions over numbers, tested without a DOM. */

/** pdf.js scale 1 is 72 dpi; 96/72 makes 100 percent the size browsers and Acrobat show. */
export const CSS_UNITS = 96 / 72;
/** Space around the page column and between pages, in CSS pixels (the plugin uses 8). */
export const PAD = 8;
export const GAP = 8;
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 4;

export type { ZoomMode };

/** A page's size in PDF points. */
export interface PageSize {
  wPt: number;
  hPt: number;
}

/** Where a page sits in the scrolling column, in CSS pixels. */
export interface Placement {
  top: number;
  height: number;
  width: number;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function clampZoom(scale: number): number {
  return clamp(scale, MIN_ZOOM, MAX_ZOOM);
}

/** Positions of all pages for a CSS scale (pdf.js scale times CSS_UNITS). */
export function layoutPages(sizes: readonly PageSize[], cssScale: number): Placement[] {
  const out: Placement[] = [];
  let y = PAD;
  for (const s of sizes) {
    const width = s.wPt * cssScale;
    const height = s.hPt * cssScale;
    out.push({ top: y, height, width });
    y += height + GAP;
  }
  return out;
}

/** Total height of the column, including the padding below the last page. */
export function columnHeight(placements: readonly Placement[]): number {
  const last = placements[placements.length - 1];
  return last ? last.top + last.height + PAD : 0;
}

/** Index of the last page whose top is at or above `y` (document coordinates); 0 for an empty or too-high `y`. */
export function indexAt(placements: readonly Placement[], y: number): number {
  let lo = 0;
  let hi = placements.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const p = placements[mid];
    if (p && p.top <= y) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/**
 * Indices `[first, last]` of the pages that intersect the viewport extended by `margin` above and below.
 * `[0, -1]` when there are no pages.
 */
export function visibleRange(
  placements: readonly Placement[],
  scrollTop: number,
  viewportHeight: number,
  margin: number,
): [number, number] {
  if (placements.length === 0) return [0, -1];
  const from = scrollTop - margin;
  const to = scrollTop + viewportHeight + margin;
  let first = indexAt(placements, from);
  const f = placements[first];
  if (f && f.top + f.height < from) first = Math.min(first + 1, placements.length - 1);
  return [first, indexAt(placements, to)];
}

/** A document position: a page and the fraction of its height above the point. */
export interface Anchor {
  index: number;
  fraction: number;
}

/** The anchor at an offset from the top of the viewport (0 is the top edge, 0.5 the centre). */
export function anchorAt(
  placements: readonly Placement[],
  scrollTop: number,
  viewportHeight: number,
  at: number,
): Anchor {
  const y = scrollTop + viewportHeight * at;
  const index = indexAt(placements, y);
  const p = placements[index];
  if (!p) return { index: 0, fraction: 0 };
  return { index, fraction: p.height > 0 ? (y - p.top) / p.height : 0 };
}

/** The scrollTop that puts `anchor` at offset `at` of the viewport. */
export function scrollTopFor(
  placements: readonly Placement[],
  anchor: Anchor,
  viewportHeight: number,
  at: number,
): number {
  const p = placements[Math.min(Math.max(anchor.index, 0), placements.length - 1)];
  if (!p) return 0;
  return Math.max(0, p.top + anchor.fraction * p.height - viewportHeight * at);
}

/**
 * The pdf.js scale for a zoom mode. Fit width uses the widest page and the viewport minus the padding on
 * both sides. Fit page also fits the height of `currentPage` (the page in the middle of the view).
 */
export function computeScale(
  mode: ZoomMode,
  sizes: readonly PageSize[],
  viewportWidth: number,
  viewportHeight: number,
  currentPage: number,
): number {
  if (typeof mode === 'number') return clampZoom(roundScale(mode));
  if (sizes.length === 0) return 1;
  const maxW = Math.max(...sizes.map((s) => s.wPt));
  const fitW = (viewportWidth - 2 * PAD) / (maxW * CSS_UNITS);
  if (mode === 'width') return clampZoom(fitW);
  const cur = sizes[clamp(currentPage, 0, sizes.length - 1)];
  const hPt = cur ? cur.hPt : Math.max(...sizes.map((s) => s.hPt));
  const fitH = (viewportHeight - 2 * PAD) / (hPt * CSS_UNITS);
  return clampZoom(Math.min(fitW, fitH));
}

function roundScale(s: number): number {
  return Math.round(s * 1000) / 1000;
}

/** One zoom button click: the plugin changes the zoom by 0.1, clamped to 25 through 400 percent. */
export function stepZoom(scale: number, direction: 1 | -1): number {
  return clampZoom(roundScale(scale + direction * 0.1));
}

/** The label of a scale as the toolbar shows it: an integer percent. */
export function zoomLabel(scale: number): string {
  return `${Math.round(scale * 100)}%`;
}
