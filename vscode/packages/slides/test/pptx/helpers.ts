import { deflateSync } from 'node:zlib';
import type {
  Box,
  Deck,
  MeasuredPage,
  MeasuredText,
  PptxInput,
  RasterLayer,
  Slide,
  SlideElement,
  SlideElementKind,
  StepRange,
  TextRange,
} from '../../src/types';
import { crc32 } from '../../src/pptx/zip';

/** A PNG with alpha, whose pixels come from a function. */
export function png(
  width: number,
  height: number,
  pixel: (x: number, y: number) => readonly [number, number, number, number],
): Uint8Array {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) raw.set(pixel(x, y), y * (width * 4 + 1) + 1 + x * 4);
  }
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}

/** Something drawn on a page of the elements layer. */
export interface Painted {
  box: Box;
  color: string;
  /** Pages it is on. All when absent. */
  pages?: number[];
}

export function find(source: string, text: string): TextRange {
  const from = source.indexOf(text);
  if (from < 0) throw new Error(`Not in the source: ${text}`);
  return { from, to: from + text.length };
}

export function element(
  source: string,
  id: string,
  kind: SlideElementKind,
  text: string,
  more: Partial<SlideElement> = {},
): SlideElement {
  const range = find(source, text);
  return { id, kind, range, innerRange: range, steps: [], ...more };
}

export function slide(index: number, more: Partial<Slide> = {}): Slide {
  return {
    index,
    range: { from: 0, to: 0 },
    bodyRange: { from: 0, to: 0 },
    options: [],
    elements: [],
    notes: [],
    stepCount: 1,
    fragile: false,
    ...more,
  };
}

export function deckOf(slides: Slide[], more: Partial<Deck> = {}): Deck {
  return {
    isBeamer: true,
    documentStart: 0,
    widthCm: 16,
    heightCm: 9,
    theme: {},
    metadata: {},
    sections: [],
    slides,
    ...more,
  };
}

export function textAt(
  id: string,
  part: number,
  x: number,
  baseline: number,
  lineWidth: number,
  style: Partial<MeasuredText['style']> = {},
): MeasuredText {
  return {
    id,
    part,
    x,
    baseline,
    lineWidth,
    style: {
      sizePt: 10.95,
      family: 'cmss',
      bold: false,
      italic: false,
      color: '#000000',
      ...style,
    },
  };
}

export function page(
  number: number,
  slideIndex: number,
  step: number,
  boxes: Record<string, Box>,
  texts: MeasuredText[] = [],
): MeasuredPage {
  return { page: number, slide: slideIndex, step, boxes, texts };
}

export const steps = (from: number, to?: number): StepRange[] => [
  to === undefined ? { from } : { from, to },
];

export interface Calls {
  layer: RasterLayer;
  page: number;
  box?: Box;
  dpi: number;
}

export function inputOf(
  source: string,
  deck: Deck,
  pages: MeasuredPage[],
  painted: Painted[] = [],
  more: Partial<PptxInput> = {},
): PptxInput & { calls: Calls[] } {
  const calls: Calls[] = [];
  return {
    source,
    deck,
    measurements: { widthCm: deck.widthCm, heightCm: deck.heightCm, pages },
    mode: 'editable',
    values: new Map(),
    loadImage: async () => undefined,
    created: new Date('2026-01-02T03:04:05Z'),
    calls,
    rasterize: async (request) => {
      calls.push(request);
      const area = request.box ?? { x: 0, y: 0, width: deck.widthCm, height: deck.heightCm };
      // Fine pictures are only stored, so the test draws them small.
      const perCm = request.dpi > 200 ? 8 : request.dpi / 2.54;
      const width = Math.max(1, Math.round(area.width * perCm));
      const height = Math.max(1, Math.round(area.height * perCm));
      return png(width, height, (px, py) => {
        if (request.layer === 'theme') return [255, 255, 255, 255];
        const x = area.x + (px + 0.5) / perCm;
        const y = area.y + (py + 0.5) / perCm;
        const hit = painted.findLast(
          ({ box, pages: on }) =>
            (on?.includes(request.page) ?? true) &&
            x >= box.x &&
            x < box.x + box.width &&
            y >= box.y &&
            y < box.y + box.height,
        );
        if (!hit) return [0, 0, 0, 0];
        const value = parseInt(hit.color.slice(1), 16);
        return [value >> 16, (value >> 8) & 255, value & 255, 255];
      });
    },
    ...more,
  };
}

/** The entries of an archive with stored entries, with their checksums tested. */
export function unzip(data: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const files = new Map<string, Uint8Array>();
  const end = data.length - 22;
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  for (let i = 0; i < count; i++) {
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(data.subarray(at + 46, at + 46 + nameLength));
    const local = view.getUint32(at + 42, true);
    const start = local + 30 + view.getUint16(local + 26, true);
    const body = data.subarray(start, start + size);
    if (crc32(body) !== view.getUint32(at + 16, true)) throw new Error(`Bad checksum: ${name}`);
    if (files.has(name)) throw new Error(`Twice in the archive: ${name}`);
    files.set(name, body);
    at += 46 + nameLength;
  }
  return files;
}

export function partsOf(data: Uint8Array): Map<string, string> {
  return new Map(
    [...unzip(data)].map(([name, body]) => [
      name,
      /\.(xml|rels)$/.test(name) ? new TextDecoder().decode(body) : '',
    ]),
  );
}
