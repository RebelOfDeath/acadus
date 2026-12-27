import { clamp } from './layout';

/** Coordinate mapping between the page column and SyncTeX's PDF points. */

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A click on a page element as a point in PDF points from the page's top left (what `synctex edit` takes). */
export function clickToPdfPoint(
  clientX: number,
  clientY: number,
  pageRect: Rect,
  wPt: number,
  hPt: number,
): { x: number; y: number } | undefined {
  if (pageRect.width <= 0 || pageRect.height <= 0) return undefined;
  return {
    x: ((clientX - pageRect.left) / pageRect.width) * wPt,
    y: ((clientY - pageRect.top) / pageRect.height) * hPt,
  };
}

export interface ForwardTarget {
  /** scrollTop that puts the target a third down from the top of the pane, as the plugin does. */
  scrollTop: number;
  /** A horizontal scroll, when the target is outside the visible columns. */
  scrollLeft: number | undefined;
  /** The band: the box of the SyncTeX result, in CSS pixels relative to the page. */
  band: { top: number; height: number; left: number | undefined; width: number | undefined };
}

/**
 * Where the PDF shows a forward SyncTeX result. `y` is the baseline of the box, so the text sits above it
 * and the band spans `[y - H, y]`. The plugin's band is 2.5 percent of the page, at least 4 px; here it is the box's own height
 * with a little padding, at least 8 px.
 */
export function forwardTarget(
  loc: { x: number; y: number; h: number; w?: number },
  page: { top: number; height: number; hPt: number },
  cssScale: number,
  viewport: { width: number; height: number; scrollLeft: number },
): ForwardTarget {
  const yCss = (loc.y / page.hPt) * page.height;
  const scrollTop = Math.max(0, page.top + yCss - viewport.height / 3);
  const xCss = loc.x * cssScale;
  const scrollLeft =
    xCss < viewport.scrollLeft || xCss > viewport.scrollLeft + viewport.width
      ? Math.max(0, xCss - viewport.width / 2)
      : undefined;
  const hasWidth = loc.w !== undefined && loc.w > 0;
  return {
    scrollTop,
    scrollLeft,
    band: {
      ...bandSpan(loc, page, cssScale),
      left: hasWidth ? loc.x * cssScale : undefined,
      width: hasWidth ? (loc.w ?? 0) * cssScale : undefined,
    },
  };
}

/** The band's place from top to bottom: from `H` above `y` down to `y`, with 1 px of padding and at least 8 px high. */
function bandSpan(
  loc: { y: number; h: number },
  page: { height: number; hPt: number },
  cssScale: number,
): { top: number; height: number } {
  const height = Math.max(loc.h * cssScale + 2, 8);
  const top = (loc.y / page.hPt) * page.height - loc.h * cssScale - 1;
  return { top: clamp(top, 0, Math.max(0, page.height - height)), height };
}

/** The band over the box of one typeset line, in CSS pixels relative to its page. */
export function boxBand(
  box: { x: number; y: number; w: number; h: number },
  page: { height: number; hPt: number },
  cssScale: number,
): { top: number; height: number; left: number; width: number } {
  return { ...bandSpan(box, page, cssScale), left: box.x * cssScale, width: box.w * cssScale };
}

export interface ClickLike {
  metaKey: boolean;
  ctrlKey: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}

/** Cmd+click on macOS, Ctrl+click elsewhere, with no other modifier (Ctrl+click is the context menu on macOS). */
export function isSyncModifier(e: ClickLike, isMac: boolean): boolean {
  if (e.altKey || e.shiftKey) return false;
  return isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}
