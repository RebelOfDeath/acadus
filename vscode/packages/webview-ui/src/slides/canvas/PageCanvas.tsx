import { useLayoutEffect, useRef } from 'preact/hooks';
import type { PageBitmaps } from '../bitmaps';
import type { DeckPdf } from '../pdf';

/** Widths are rounded up to this many pixels, so that a small change of size does not draw the page again. */
const STEP = 16;

export const pixelWidth = (cssWidth: number): number =>
  Math.min(4096, Math.ceil((cssWidth * (window.devicePixelRatio || 1)) / STEP) * STEP);

/**
 * One page of a compiled deck. The page before stays until the new one is drawn, so nothing flickers while TeX runs,
 * while zooming and between steps.
 */
export function PageCanvas(props: {
  bitmaps: PageBitmaps;
  pdf: DeckPdf;
  page: number;
  /** In CSS pixels. */
  width: number;
  /** Lower is drawn earlier. */
  priority?: number;
  onDrawn?: (canvas: HTMLCanvasElement) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawn = useRef(props.onDrawn);
  drawn.current = props.onDrawn;
  const { bitmaps, pdf, page, priority } = props;
  const width = pixelWidth(props.width);
  useLayoutEffect(() => {
    let wanted = true;
    const show = (bitmap: HTMLCanvasElement) => {
      const canvas = ref.current;
      if (!wanted || !canvas) return;
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
      drawn.current?.(canvas);
    };
    const known = bitmaps.peek(pdf, page, width);
    if (known) show(known);
    else void bitmaps.get(pdf, page, width, priority).then((bitmap) => bitmap && show(bitmap));
    return () => {
      wanted = false;
    };
  }, [bitmaps, pdf, page, width, priority]);
  return <canvas ref={ref} class="sl-bitmap" aria-hidden="true" />;
}
