import { inflateSync } from 'node:zlib';

/** What an image file is, judged by its bytes. */
export type ImageKind = 'png' | 'jpg' | 'pdf' | 'svg' | 'eps';

export function sniffImage(data: Uint8Array): ImageKind | undefined {
  const head = Buffer.from(data.subarray(0, 4096));
  if (head.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpg';
  const ascii = head.toString('latin1');
  if (ascii.startsWith('%PDF-')) return 'pdf';
  if (ascii.startsWith('%!PS')) return 'eps';
  // The root element, after the XML declaration, comments and a document type.
  const text = head
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^[>]*(\[[\s\S]*?\])?\s*>/g, '')
    .trimStart();
  return /^<(\w+:)?svg[\s/>]/.test(text) ? 'svg' : undefined;
}

/** A size in TeX points (72.27 to the inch). */
export interface ImageSize {
  readonly widthPt: number;
  readonly heightPt: number;
}

const PT_PER_INCH = 72.27;
const PT_PER_BP = 72.27 / 72;

function fromPixels(width: number, height: number, xDpi: number, yDpi: number): ImageSize {
  return {
    widthPt: (width / (xDpi > 0 ? xDpi : 72)) * PT_PER_INCH,
    heightPt: (height / (yDpi > 0 ? yDpi : 72)) * PT_PER_INCH,
  };
}

function pngSize(data: Buffer): ImageSize | undefined {
  if (data.length < 24) return undefined;
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  let xDpi = 72;
  let yDpi = 72;
  for (let at = 8; at + 12 <= data.length; at += 12 + data.readUInt32BE(at)) {
    const type = data.toString('latin1', at + 4, at + 8);
    if (type === 'IDAT') break;
    // Unit 1 is pixels per metre. Unit 0 gives only an aspect ratio.
    if (type === 'pHYs' && at + 17 <= data.length && data[at + 16] === 1) {
      xDpi = data.readUInt32BE(at + 8) * 0.0254;
      yDpi = data.readUInt32BE(at + 12) * 0.0254;
    }
  }
  return width > 0 && height > 0 ? fromPixels(width, height, xDpi, yDpi) : undefined;
}

function exifDpi(data: Buffer): { x: number; y: number } | undefined {
  if (data.toString('latin1', 0, 4) !== 'Exif') return undefined;
  const tiff = data.subarray(6);
  if (tiff.length < 8) return undefined;
  const little = tiff.toString('latin1', 0, 2) === 'II';
  const u16 = (at: number): number => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const u32 = (at: number): number => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return undefined;
  let x = 0;
  let y = 0;
  let unit = 2;
  for (let i = 0, at = ifd + 2; i < u16(ifd) && at + 12 <= tiff.length; i++, at += 12) {
    const tag = u16(at);
    if (tag === 0x0128) unit = u16(at + 8);
    if (tag === 0x011a || tag === 0x011b) {
      const offset = u32(at + 8);
      if (offset + 8 > tiff.length) continue;
      const value = u32(offset) / (u32(offset + 4) || 1);
      if (tag === 0x011a) x = value;
      else y = value;
    }
  }
  const scale = unit === 3 ? 2.54 : unit === 2 ? 1 : 0;
  return x > 0 && y > 0 && scale > 0 ? { x: x * scale, y: y * scale } : undefined;
}

function jpgSize(data: Buffer): ImageSize | undefined {
  let jfif: { x: number; y: number } | undefined;
  let exif: { x: number; y: number } | undefined;
  for (let at = 2; at + 4 <= data.length;) {
    if (data[at] !== 0xff) return undefined;
    const marker = data[at + 1] as number;
    if (marker === 0xff) {
      at++;
      continue;
    }
    const length = data.readUInt16BE(at + 2);
    const body = data.subarray(at + 4, at + 2 + length);
    if (marker === 0xe0 && body.toString('latin1', 0, 4) === 'JFIF' && body.length >= 12) {
      const scale = body[7] === 2 ? 2.54 : body[7] === 1 ? 1 : 0;
      if (scale > 0) jfif = { x: body.readUInt16BE(8) * scale, y: body.readUInt16BE(10) * scale };
    } else if (marker === 0xe1) {
      exif = exifDpi(body) ?? exif;
    } else if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc &&
      body.length >= 5
    ) {
      const dpi = jfif ?? exif ?? { x: 72, y: 72 };
      return fromPixels(body.readUInt16BE(3), body.readUInt16BE(1), dpi.x, dpi.y);
    }
    at += 2 + length;
  }
  return undefined;
}

/** The first crop box (else media box) of a PDF, looking into compressed object streams too. */
function pdfSize(data: Buffer): ImageSize | undefined {
  const raw = data.toString('latin1');
  const texts = [raw];
  const streams = /stream\r?\n/g;
  for (let match = streams.exec(raw); match; match = streams.exec(raw)) {
    const start = match.index + match[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    if (/\/ObjStm/.test(raw.slice(Math.max(0, match.index - 300), match.index))) {
      try {
        texts.push(inflateSync(data.subarray(start, end)).toString('latin1'));
      } catch {
        // Not a stream this can read.
      }
    }
    streams.lastIndex = end + 'endstream'.length;
  }
  for (const box of ['CropBox', 'MediaBox']) {
    const pattern = new RegExp(
      `/${box}\\s*\\[\\s*(-?[\\d.]+)\\s+(-?[\\d.]+)\\s+(-?[\\d.]+)\\s+(-?[\\d.]+)`,
    );
    for (const text of texts) {
      const found = pattern.exec(text);
      if (found) {
        const [x1, y1, x2, y2] = found.slice(1).map(Number) as [number, number, number, number];
        return {
          widthPt: Math.abs(x2 - x1) * PT_PER_BP,
          heightPt: Math.abs(y2 - y1) * PT_PER_BP,
        };
      }
    }
  }
  return undefined;
}

function epsSize(data: Buffer): ImageSize | undefined {
  const found = /%%BoundingBox:\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/.exec(
    data.toString('latin1'),
  );
  if (!found) return undefined;
  const [x1, y1, x2, y2] = found.slice(1).map(Number) as [number, number, number, number];
  return { widthPt: (x2 - x1) * PT_PER_BP, heightPt: (y2 - y1) * PT_PER_BP };
}

/** The size of an SVG from its `width` and `height` (CSS units, 96 to the inch) or else its `viewBox`. */
export function svgSize(svg: string): ImageSize | undefined {
  const root = /<(?:\w+:)?svg[\s\S]*?>/.exec(svg)?.[0];
  if (!root) return undefined;
  const perInch: Record<string, number> = {
    '': 96,
    px: 96,
    pt: 72,
    bp: 72,
    pc: 6,
    in: 1,
    cm: 2.54,
    mm: 25.4,
  };
  const length = (name: string): number | undefined => {
    const found = new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)\\s*(\\w*)\\s*["']`).exec(root);
    const unit = found ? perInch[found[2] as string] : undefined;
    return unit === undefined ? undefined : (Number(found?.[1]) / unit) * PT_PER_INCH;
  };
  const width = length('width');
  const height = length('height');
  if (width && height) return { widthPt: width, heightPt: height };
  const box = /\sviewBox\s*=\s*["']\s*\S+[\s,]+\S+[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(root);
  return box
    ? { widthPt: Number(box[1]) * PT_PER_BP, heightPt: Number(box[2]) * PT_PER_BP }
    : undefined;
}

/** The size TeX would give the file, or `undefined` when the bytes do not say. */
export function naturalSize(kind: ImageKind, data: Uint8Array): ImageSize | undefined {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  switch (kind) {
    case 'png':
      return pngSize(bytes);
    case 'jpg':
      return jpgSize(bytes);
    case 'pdf':
      return pdfSize(bytes);
    case 'eps':
      return epsSize(bytes);
    case 'svg':
      return svgSize(bytes.toString('utf8'));
  }
}

/** A reference an SVG makes to something outside itself, or `undefined`. Converting one must read no other file. */
export function externalReference(svg: string): string | undefined {
  if (/<!ENTITY/i.test(svg)) return 'an entity declaration';
  // Links (`<a href>`) are part of the picture and load nothing.
  const text = svg.replace(/<a[\s>][^>]*>/gi, '');
  const reference = /(?:\bhref\s*=\s*["']|url\(\s*["']?|@import\s+["'])\s*([^"')\s]*)/gi;
  for (const match of text.matchAll(reference)) {
    const target = match[1] as string;
    if (target !== '' && !target.startsWith('#') && !/^data:/i.test(target)) return target;
  }
  return undefined;
}
