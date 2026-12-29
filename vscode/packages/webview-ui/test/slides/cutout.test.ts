import { describe, expect, it } from 'vitest';
import { clearBackground, edgeColor } from '../../src/slides/canvas/cutout';

const pixels = (width: number, height: number, at: (x: number, y: number) => number[]) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) data.set([...at(x, y), 255], (y * width + x) * 4);
  return { data, width, height };
};

describe('cutting an element out of the page', () => {
  it('finds the color around it', () => {
    const page = pixels(6, 4, (x, y) => (x === 2 && y === 2 ? [0, 0, 0] : [250, 250, 240]));
    expect(edgeColor(page)).toEqual([250, 250, 240]);
    expect(edgeColor(pixels(6, 4, (x, y) => [x * 9, y * 9, 0]))).toBeUndefined();
  });

  it('keeps what is drawn, over any color, and drops the background', () => {
    const page = pixels(
      3,
      1,
      (x) =>
        [
          [200, 200, 200],
          [100, 100, 100],
          [0, 0, 0],
        ][x]!,
    );
    clearBackground(page, [200, 200, 200]);
    expect([...page.data]).toEqual([200, 200, 200, 0, 0, 0, 0, 128, 0, 0, 0, 255]);
  });
});
