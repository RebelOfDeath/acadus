import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import type { FileSystem } from '../contracts';
import type { PdfBox } from './SyncTeXService';

/**
 * Reads the `.synctex.gz` file itself, for what `synctex view` does not print: which part of a typeset line comes
 * from which source line. Kotlin: `SyncTeXFile.kt`.
 */

/** A part of a typeset line that comes from one source line, in points from the page's left. */
export interface LinePart {
  tag: number;
  line: number;
  start: number;
  end: number;
}

/** A horizontal box of the page: `x` is its left edge and `y` its bottom edge, in points from the page's top left. */
export interface TypesetLine extends PdfBox {
  parts: LinePart[];
}

export interface SyncTeXFile {
  /** Input files as TeX named them, by tag. */
  inputs: Map<number, string>;
  /** Horizontal boxes with parts, by page. */
  lines: Map<number, TypesetLine[]>;
}

/** Scaled points in a PDF point: 65536 * 72.27 / 72. */
const SP_PER_PT = 65781.76;
const RECORD =
  /^([a-z$([])(\d+),(\d+)(?:,-?\d+)?:(-?\d+),(=|-?\d+)(?::(-?\d+)(?:,(-?\d+),(-?\d+))?)?/;

interface Source {
  tag: number;
  line: number;
}

interface Frame extends Source {
  horizontal: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
  /** Where the next word starts: the end of the last glue. */
  cursor: number;
  /** The end of the word being read; `undefined` between words. */
  end: number | undefined;
  last: Source | undefined;
  parts: LinePart[];
}

function sameSource(a: Source, b: Source): boolean {
  return a.tag === b.tag && a.line === b.line;
}

function addContent(frame: Frame, end: number, source: Source): void {
  frame.end = Math.max(frame.end ?? frame.cursor, end);
  if (!sameSource(source, frame)) frame.last = source;
}

/**
 * Ends the word being read. TeX makes the glue after a word while it reads the line the word is on, so the glue names
 * the word's line; the records inside a word carry the line of the glue before it. What TeX adds at the end of a
 * paragraph has the line of the box, which is where the paragraph ended, and says nothing about the word.
 */
function endWord(frame: Frame, after: Source | undefined): void {
  if (frame.end === undefined) return;
  const source = after && !sameSource(after, frame) ? after : (frame.last ?? frame);
  const previous = frame.parts.at(-1);
  if (previous && sameSource(previous, source)) previous.end = frame.end;
  else
    frame.parts.push({ tag: source.tag, line: source.line, start: frame.cursor, end: frame.end });
  frame.cursor = frame.end;
  frame.end = undefined;
}

/** Parses the text of an uncompressed SyncTeX file. Records it does not know are skipped. */
export function parseSyncTeXFile(text: string): SyncTeXFile {
  const inputs = new Map<number, string>();
  const lines = new Map<number, TypesetLine[]>();
  let unit = 1;
  let magnification = 1000;
  let page = 0;
  let inForm = false;
  let lastY = 0;
  let stack: Frame[] = [];
  for (const row of text.split(/\r?\n/)) {
    const kind = row.charAt(0);
    if (kind === 'I' && row.startsWith('Input:')) {
      const colon = row.indexOf(':', 6);
      if (colon > 0) inputs.set(Number(row.slice(6, colon)), row.slice(colon + 1));
    } else if (kind === 'U' && row.startsWith('Unit:')) unit = Number(row.slice(5)) || 1;
    else if (kind === 'M' && row.startsWith('Magnification:'))
      magnification = Number(row.slice(14)) || 1000;
    else if (kind === 'P' && row.startsWith('Postamble:')) break;
    else if (kind === '{') {
      page = Number(row.slice(1));
      stack = [];
    } else if (kind === '<') inForm = true;
    else if (kind === '>') inForm = false;
    else if (inForm) continue;
    else if (kind === ')' || kind === ']') {
      const frame = stack.pop();
      if (!frame) continue;
      if (frame.horizontal) {
        endWord(frame, undefined);
        if (frame.parts.length > 0) {
          const pt = (unit * magnification) / 1000 / SP_PER_PT;
          const onPage = lines.get(page) ?? [];
          lines.set(page, onPage);
          onPage.push({
            page,
            x: frame.x * pt,
            y: (frame.y + frame.depth) * pt,
            width: frame.width * pt,
            height: (frame.height + frame.depth) * pt,
            parts: frame.parts.map((p) => ({ ...p, start: p.start * pt, end: p.end * pt })),
          });
        }
      }
    } else {
      const m = RECORD.exec(row);
      if (!m) continue;
      const source = { tag: Number(m[2]), line: Number(m[3]) };
      const x = Number(m[4]);
      const y = m[5] === '=' ? lastY : Number(m[5]);
      lastY = y;
      const width = Number(m[6] ?? 0);
      const parent = stack.at(-1);
      if (kind === '(' || kind === '[') {
        if (parent?.horizontal && width > 0) addContent(parent, x + width, source);
        stack.push({
          ...source,
          horizontal: kind === '(',
          x,
          y,
          width,
          height: Number(m[7] ?? 0),
          depth: Number(m[8] ?? 0),
          cursor: x,
          end: undefined,
          last: undefined,
          parts: [],
        });
      } else if (parent?.horizontal) {
        if (kind === 'k' || kind === 'g') {
          endWord(parent, source);
          parent.cursor = Math.max(parent.cursor, x);
        } else if (kind === 'h' || kind === 'v') {
          // An empty box: the indent of a paragraph, or a strut.
          if (parent.end === undefined) parent.cursor = Math.max(parent.cursor, x + width);
        } else if (kind === 'x' || kind === '$') addContent(parent, x, source);
        else if (kind === 'r') addContent(parent, x + width, source);
      }
    }
  }
  return { inputs, lines };
}

/** The view tool and the file differ a little where glyphs stick out of the box. */
const Y_TOLERANCE_PT = 0.5;
const X_TOLERANCE_PT = 4;

/**
 * Cuts each box to the words that come from `line` of the input files `tags`. A box whose words all come from other
 * lines is left out when another box has some. Boxes that are not in the file stay as they are.
 */
export function trimBoxes(
  boxes: PdfBox[],
  file: SyncTeXFile,
  tags: ReadonlySet<number>,
  line: number,
): PdfBox[] {
  let trimmed = false;
  const result = boxes.map((box) => {
    const typeset = (file.lines.get(box.page) ?? []).filter(
      (l) =>
        Math.abs(l.y - box.y) <= Y_TOLERANCE_PT &&
        Math.abs(l.height - box.height) <= Y_TOLERANCE_PT &&
        Math.abs(l.x - box.x) <= X_TOLERANCE_PT &&
        Math.abs(l.width - box.width) <= X_TOLERANCE_PT,
    );
    if (typeset.length === 0) return { box, other: false };
    const parts = typeset
      .flatMap((l) => l.parts)
      .filter((p) => p.line === line && tags.has(p.tag) && p.end > p.start);
    if (parts.length === 0) return { box, other: true };
    trimmed = true;
    const start = Math.min(...parts.map((p) => p.start));
    const end = Math.max(...parts.map((p) => p.end));
    return { box: { ...box, x: start, width: end - start }, other: false };
  });
  return result.filter((r) => !trimmed || !r.other).map((r) => r.box);
}

/** A larger file is not read: the highlight then covers whole lines. */
const MAX_COMPRESSED_BYTES = 24 * 1024 * 1024;
const MAX_TEXT_BYTES = 256 * 1024 * 1024;

/** Cuts the boxes of a lookup to the words of the source line. Keeps the last file it read. */
export class SyncTeXTrimmer {
  private loaded: { key: string; file: Promise<SyncTeXFile | undefined> } | undefined;

  constructor(private readonly fs: FileSystem) {}

  /** `boxes` cut to the words of `line` in `texFile`, or `boxes` as they are when the SyncTeX file cannot tell. */
  async trim(boxes: PdfBox[], texFile: string, line: number, pdf: string): Promise<PdfBox[]> {
    if (boxes.length === 0) return boxes;
    const file = await this.load(pdf);
    if (!file) return boxes;
    const dir = path.dirname(pdf);
    const real = (p: string): Promise<string> => this.fs.realpath(p).catch(() => p);
    const wanted = new Set([path.resolve(texFile), await real(texFile)]);
    const tags = new Set<number>();
    for (const [tag, name] of file.inputs) {
      if (path.basename(name) !== path.basename(texFile)) continue;
      const full = path.resolve(dir, name);
      if (wanted.has(full) || wanted.has(await real(full))) tags.add(tag);
    }
    return tags.size === 0 ? boxes : trimBoxes(boxes, file, tags, line);
  }

  private async load(pdf: string): Promise<SyncTeXFile | undefined> {
    const base = pdf.replace(/\.pdf$/i, '');
    for (const name of [`${base}.synctex.gz`, `${base}.synctex`]) {
      const stat = await this.fs.stat(name).catch(() => undefined);
      if (!stat || stat.size > MAX_COMPRESSED_BYTES) continue;
      const key = `${name}\u0000${stat.mtimeMs}\u0000${stat.size}`;
      if (this.loaded?.key !== key) this.loaded = { key, file: this.read(name) };
      return this.loaded.file;
    }
    return undefined;
  }

  private async read(name: string): Promise<SyncTeXFile | undefined> {
    try {
      const bytes = await this.fs.readFile(name);
      const text = name.endsWith('.gz')
        ? await promisify(gunzip)(bytes, { maxOutputLength: MAX_TEXT_BYTES })
        : Buffer.from(bytes);
      return parseSyncTeXFile(text.toString('utf8'));
    } catch {
      return undefined; // Being written, or damaged: whole lines are marked.
    }
  }
}
