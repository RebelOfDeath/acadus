import type { Box } from '../engine';

/** Pieces of the compiled page that follow the pointer until TeX has drawn the slide again. */

export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

type Rgb = [number, number, number];

/**
 * The color around the edge of a part of the page, when it is the same nearly everywhere there. Undefined over a
 * picture or where the edge cuts through something.
 */
export function edgeColor({ data, width, height }: Pixels, share = 0.7): Rgb | undefined {
  const counts = new Map<number, number>();
  let total = 0;
  const count = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    const key = (data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    total++;
  };
  for (let x = 0; x < width; x++) {
    count(x, 0);
    if (height > 1) count(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    count(0, y);
    if (width > 1) count(width - 1, y);
  }
  let best = -1;
  let most = 0;
  for (const [key, n] of counts)
    if (n > most) {
      most = n;
      best = key;
    }
  if (best < 0 || most / total < share) return undefined;
  return [best >> 16, (best >> 8) & 255, best & 255];
}

/**
 * Makes the background see-through: a pixel keeps the share of itself that is not background, as if it had been drawn
 * over it. Text and lines come out without a box around them.
 */
export function clearBackground({ data }: Pixels, [r, g, b]: Rgb): void {
  for (let i = 0; i < data.length; i += 4) {
    let alpha = 0;
    for (const [value, back] of [
      [data[i]!, r],
      [data[i + 1]!, g],
      [data[i + 2]!, b],
    ] as const) {
      const room = value > back ? 255 - back : back;
      alpha = Math.max(alpha, room === 0 ? 0 : Math.abs(value - back) / room);
    }
    if (alpha < 0.02) {
      data[i + 3] = 0;
      continue;
    }
    if (alpha >= 1) continue;
    data[i] = back(data[i]!, r, alpha);
    data[i + 1] = back(data[i + 1]!, g, alpha);
    data[i + 2] = back(data[i + 2]!, b, alpha);
    data[i + 3] = Math.round(alpha * 255);
  }
}

const back = (value: number, under: number, alpha: number) =>
  Math.round((value - under * (1 - alpha)) / alpha);

export interface Cutout {
  canvas: HTMLCanvasElement;
  /** What to paint where the element was. Undefined when the page around it is not of one color. */
  color: string | undefined;
}

/** Cuts a box out of a drawn page that is `widthCm` wide. */
export function cutOut(page: HTMLCanvasElement, box: Box, widthCm: number): Cutout | undefined {
  const scale = page.width / widthCm;
  const x = Math.max(0, Math.floor(box.x * scale));
  const y = Math.max(0, Math.floor(box.y * scale));
  const width = Math.min(page.width - x, Math.ceil(box.width * scale));
  const height = Math.min(page.height - y, Math.ceil(box.height * scale));
  if (width < 1 || height < 1) return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return undefined;
  context.drawImage(page, x, y, width, height, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height);
  // A box that is tight around lines has their color at its edge. The page just outside it says more.
  const color = edgeColor(pixels) ?? around(page, box, widthCm, 0.7);
  if (color) {
    clearBackground(pixels, color);
    context.putImageData(pixels, 0, 0);
  }
  return { canvas, color: color && `rgb(${color.join(', ')})` };
}

/** The background of the page at a box, for the field that covers it while its text is edited. */
export function backgroundAt(
  page: HTMLCanvasElement,
  box: Box,
  widthCm: number,
): string | undefined {
  const color = around(page, box, widthCm, 0.5) ?? around(page, box, widthCm, 0.2);
  return color && `rgb(${color.join(', ')})`;
}

/** The color of the page just outside a box. */
function around(
  page: HTMLCanvasElement,
  box: Box,
  widthCm: number,
  share: number,
): Rgb | undefined {
  const scale = page.width / widthCm;
  const pad = 2;
  const x = Math.max(0, Math.floor(box.x * scale) - pad);
  const y = Math.max(0, Math.floor(box.y * scale) - pad);
  const width = Math.min(page.width - x, Math.ceil(box.width * scale) + 2 * pad);
  const height = Math.min(page.height - y, Math.ceil(box.height * scale) + 2 * pad);
  if (width < 1 || height < 1) return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context?.drawImage(page, x, y, width, height, 0, 0, width, height);
  const pixels = context?.getImageData(0, 0, width, height);
  return pixels && edgeColor(pixels, share);
}
