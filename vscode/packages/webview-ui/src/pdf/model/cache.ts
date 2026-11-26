/** The page canvas cache: a byte budget, and which pages to release when it is exceeded. */

/** 96 MB of canvases per viewer (docs/spikes/pdf-viewer.md; decision L18). */
export const DEFAULT_CACHE_BYTES = 96 * 1024 * 1024;
/** Largest canvas in device pixels before the output scale is reduced (pdf.js uses 2^24 on most platforms). */
export const MAX_CANVAS_PIXELS = 16_777_216;

/** Output scale (canvas pixels per CSS pixel): the device pixel ratio, reduced when the canvas would be too large. */
export function outputScale(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  maxPixels = MAX_CANVAS_PIXELS,
): number {
  const ratio = dpr > 0 && Number.isFinite(dpr) ? dpr : 1;
  if (cssWidth * cssHeight * ratio * ratio > maxPixels)
    return Math.sqrt(maxPixels / (cssWidth * cssHeight));
  return ratio;
}

/** Bytes of a canvas of this size (four bytes per pixel). */
export function canvasBytes(widthPx: number, heightPx: number): number {
  return widthPx * heightPx * 4;
}

export interface CacheEntry {
  index: number;
  bytes: number;
  /** Distance of the page's centre from the viewport centre, in CSS pixels. */
  distance: number;
}

/**
 * The pages whose canvases to release so the total fits the budget. Pages in `[first, last]` (the render
 * window) are never released; the others go farthest first, until the total fits.
 */
export function planEviction(
  entries: readonly CacheEntry[],
  first: number,
  last: number,
  budget: number,
): number[] {
  let total = 0;
  for (const e of entries) total += e.bytes;
  if (total <= budget) return [];
  const candidates = entries
    .filter((e) => e.bytes > 0 && (e.index < first || e.index > last))
    .sort((a, b) => b.distance - a.distance);
  const out: number[] = [];
  for (const c of candidates) {
    if (total <= budget) break;
    total -= c.bytes;
    out.push(c.index);
  }
  return out;
}
