import path from 'node:path';
import { type AcadusWorkspace, serviceKey } from '../contracts';
import { SyncTeXTrimmer } from './SyncTeXFile';

/**
 * A place in the PDF. `x` and `y` are in PDF points from the page's top left, `height` is synctex's `H` and
 * `width` its `W`, the size of the box that holds the line. `width` is `undefined` when synctex printed no `W`.
 */
export interface PdfLocation {
  page: number;
  x: number;
  y: number;
  height: number;
  width?: number;
  /** The boxes to mark, one per typeset line, cut to the words of the source line. Absent when synctex printed no complete box. */
  boxes?: PdfBox[];
}

/** The box of one typeset line, in PDF points from the page's top left: `x` is its left edge and `y` its bottom edge. */
export interface PdfBox {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A place in a source file. `filePath` is absolute when it could be resolved. `line` is 1-based, `column` 0-based or synctex's -1. */
export interface SourceLocation {
  filePath: string;
  line: number;
  column: number;
}

const AVAILABLE_TIMEOUT_MS = 5_000;
const LOOKUP_TIMEOUT_MS = 10_000;
const FORWARD_CACHE_SIZE = 512;

const INTEGER = /^[+-]?\d+$/;
const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

function toInt(text: string): number | undefined {
  const trimmed = text.trim();
  return INTEGER.test(trimmed) ? Number.parseInt(trimmed, 10) : undefined;
}

function toDouble(text: string): number | undefined {
  const trimmed = text.trim();
  return DECIMAL.test(trimmed) ? Number.parseFloat(trimmed) : undefined;
}

/**
 * The location in `synctex view` output. All four of `Page:`, `x:`, `y:` and `H:` are required, `W:` is
 * returned as `width` when present; the first record that has the four wins. Kotlin: `SyncTeXService.parseViewOutput`.
 */
export function parseViewOutput(output: string): PdfLocation | undefined {
  let page: number | undefined;
  let x: number | undefined;
  let y: number | undefined;
  let height: number | undefined;
  let width: number | undefined;
  for (const line of output.split(/\r\n|\r|\n/)) {
    // The first complete record wins: a `Page:` after it starts the next record, and one after an
    // incomplete record starts afresh.
    if (line.startsWith('Page:')) {
      if (page !== undefined && x !== undefined && y !== undefined && height !== undefined) break;
      width = undefined;
      page = toInt(line.slice('Page:'.length));
    } else if (line.startsWith('x:')) x = toDouble(line.slice('x:'.length));
    else if (line.startsWith('y:')) y = toDouble(line.slice('y:'.length));
    else if (line.startsWith('W:')) width = toDouble(line.slice('W:'.length));
    else if (line.startsWith('H:')) height = toDouble(line.slice('H:'.length));
  }
  return page !== undefined && x !== undefined && y !== undefined && height !== undefined
    ? { page, x, y, height, ...(width === undefined ? {} : { width }) }
    : undefined;
}

/** A box counts as a container of a line when it is this many times higher, and higher than {@link CONTAINER_MIN_PT}. */
const CONTAINER_RATIO = 3;
const CONTAINER_MIN_PT = 72;
const BOX_TOLERANCE_PT = 0.5;
/** A box this high is the text block or a column. It says nothing about the line, so the matched point is marked in it. */
const TEXT_BLOCK_MIN_PT = 300;
const LINE_ABOVE_PT = 8;
const LINE_BELOW_PT = 2;

function isInside(inner: PdfBox, outer: PdfBox): boolean {
  return (
    inner.page === outer.page &&
    inner.x >= outer.x - BOX_TOLERANCE_PT &&
    inner.x + inner.width <= outer.x + outer.width + BOX_TOLERANCE_PT &&
    inner.y <= outer.y + BOX_TOLERANCE_PT &&
    inner.y - inner.height >= outer.y - outer.height - BOX_TOLERANCE_PT
  );
}

/**
 * The boxes of every record in `synctex view` output, in reading order of the output. A source line that wraps
 * has one record per typeset line, and each names the box of that line: `h` and `v` are its left and bottom
 * edge, `W` and `H` its size (`x` and `y` are a point inside it). A box around other results, such as the whole
 * column, is left out, and so is a box inside another result. When there is only the column, as for a blank
 * line or a macro that makes whole paragraphs, the box is one line of text at the matched point. Kotlin: `parseViewBoxes`.
 */
export function parseViewBoxes(output: string): PdfBox[] {
  const all: PdfBox[] = [];
  const baselines = new Map<PdfBox, number>();
  let page: number | undefined;
  let fields = new Map<string, number | undefined>();
  const finish = (): void => {
    const x = fields.get('h');
    const y = fields.get('v');
    const width = fields.get('W');
    const height = fields.get('H');
    if (page === undefined || x === undefined || y === undefined) return;
    if (width === undefined || height === undefined || width <= 0 || height <= 0) return;
    const box = { page, x, y, width, height };
    all.push(box);
    const baseline = fields.get('y');
    if (baseline !== undefined) baselines.set(box, baseline);
  };
  for (const line of output.split(/\r\n|\r|\n/)) {
    if (line.startsWith('Page:')) {
      finish();
      fields = new Map();
      page = toInt(line.slice('Page:'.length));
    } else if (/^[hvyWH]:/.test(line)) fields.set(line.charAt(0), toDouble(line.slice(2)));
  }
  finish();

  const lines = all
    .filter(
      (box) =>
        box.height <= CONTAINER_MIN_PT ||
        !all.some((other) => box.height > CONTAINER_RATIO * other.height && isInside(other, box)),
    )
    .map((box) => {
      const baseline = baselines.get(box);
      return box.height < TEXT_BLOCK_MIN_PT || baseline === undefined
        ? box
        : { ...box, y: baseline + LINE_BELOW_PT, height: LINE_ABOVE_PT + LINE_BELOW_PT };
    });
  // Largest first, so that of two equal boxes the first one stays.
  const kept = new Set<PdfBox>();
  for (const box of [...lines].sort((a, b) => b.width * b.height - a.width * a.height))
    if (![...kept].some((other) => isInside(box, other))) kept.add(box);
  return lines.filter((box) => kept.has(box));
}

/**
 * The location in `synctex edit` output. `Input:` and `Line:` are required; the column defaults to 0.
 * The path is returned as printed; {@link SyncTeXService.inverse} makes it absolute. Kotlin: `parseEditOutput`.
 */
export function parseEditOutput(output: string): SourceLocation | undefined {
  let filePath: string | undefined;
  let line: number | undefined;
  let column: number | undefined;
  for (const text of output.split(/\r\n|\r|\n/)) {
    if (text.startsWith('Input:')) filePath = text.slice('Input:'.length).trim();
    else if (text.startsWith('Line:')) line = toInt(text.slice('Line:'.length));
    else if (text.startsWith('Column:')) column = toInt(text.slice('Column:'.length));
    if (filePath !== undefined && line !== undefined && column !== undefined) break;
  }
  if (filePath === undefined || line === undefined) return undefined;
  return { filePath, line, column: column ?? 0 };
}

/**
 * Looks up positions with the `synctex` command line tool, as a thin wrapper. An unavailable `synctex`
 * makes every lookup return `undefined` without an error. Kotlin: `SyncTeXService`.
 *
 * Differs from Kotlin in one place: a relative `Input:` path of `synctex edit` is read from the PDF's folder
 * first (where TeX ran), then from the project root.
 */
export class SyncTeXService {
  private available: Promise<boolean> | undefined;
  private readonly forwardCache = new Map<string, PdfLocation>();

  private readonly trimmer: SyncTeXTrimmer;

  constructor(private readonly workspace: AcadusWorkspace) {
    this.trimmer = new SyncTeXTrimmer(workspace.platform.fs);
  }

  /** Runs `synctex help` once per session (5 s); any exit code but 127 and any launch failure other than a missing program counts as available. */
  isAvailable(): Promise<boolean> {
    this.available ??= this.workspace.platform.process
      .run({ argv: ['synctex', 'help'], timeoutMs: AVAILABLE_TIMEOUT_MS })
      .then((result) => result.startError === undefined && result.exitCode !== 127);
    return this.available;
  }

  /** The PDF position of `line` (1-based) in `texFile`, for the PDF `pdf`. Results are cached by file, line and PDF modification time. */
  async forward(texFile: string, line: number, pdf: string): Promise<PdfLocation | undefined> {
    const { fs } = this.workspace.platform;
    const pdfMtime = (await fs.stat(pdf).catch(() => undefined))?.mtimeMs ?? 0;
    const cacheKey = `${texFile}\u0000${line}\u0000${pdfMtime}`;
    const cached = this.forwardCache.get(cacheKey);
    if (cached) {
      this.forwardCache.delete(cacheKey);
      this.forwardCache.set(cacheKey, cached);
      return cached;
    }

    const pdfDir = path.dirname(pdf);
    const inside = path.relative(pdfDir, texFile);
    // synctex expects the tex path as seen at compile time: relative to the compile folder.
    const texRelPath =
      inside.length > 0 && !inside.startsWith('..') && !path.isAbsolute(inside)
        ? inside.split(path.sep).join('/')
        : texFile;

    const output =
      (await this.runView(line, texRelPath, pdf, pdfDir)) ??
      (await this.runView(line, texFile, pdf, pdfDir));
    if (output === undefined) return undefined;
    const first = parseViewOutput(output);
    if (!first) return undefined;
    const boxes = await this.trimmer.trim(parseViewBoxes(output), texFile, line, pdf);
    const location: PdfLocation = boxes.length > 0 ? { ...first, boxes } : first;
    this.forwardCache.set(cacheKey, location);
    if (this.forwardCache.size > FORWARD_CACHE_SIZE) {
      const eldest = this.forwardCache.keys().next();
      if (!eldest.done) this.forwardCache.delete(eldest.value);
    }
    return location;
  }

  /** The source position of the point (`xPt`, `yPt`) on `page` of `pdf`. */
  async inverse(
    page: number,
    xPt: number,
    yPt: number,
    pdf: string,
  ): Promise<SourceLocation | undefined> {
    const pdfDir = path.dirname(pdf);
    const result = await this.workspace.platform.process.run({
      argv: ['synctex', 'edit', '-o', `${page}:${xPt}:${yPt}:${path.basename(pdf)}`],
      cwd: pdfDir,
      timeoutMs: LOOKUP_TIMEOUT_MS,
    });
    if (result.startError || result.exitCode !== 0) return undefined;
    const location = parseEditOutput(result.stdout);
    if (!location) return undefined;
    const resolved = await this.resolveTexPath(location.filePath, pdfDir);
    return { ...location, filePath: resolved ?? location.filePath };
  }

  private async runView(
    line: number,
    texPath: string,
    pdf: string,
    workDir: string,
  ): Promise<string | undefined> {
    const result = await this.workspace.platform.process.run({
      argv: ['synctex', 'view', '-i', `${line}:0:${texPath}`, '-o', path.basename(pdf)],
      cwd: workDir,
      timeoutMs: LOOKUP_TIMEOUT_MS,
    });
    return !result.startError && result.exitCode === 0 && result.stdout.includes('Page:')
      ? result.stdout
      : undefined;
  }

  private async resolveTexPath(file: string, pdfDir: string): Promise<string | undefined> {
    const { fs } = this.workspace.platform;
    const exists = async (candidate: string): Promise<boolean> =>
      (await fs.stat(candidate).catch(() => undefined)) !== undefined;
    if (path.isAbsolute(file)) return (await exists(file)) ? path.normalize(file) : undefined;
    for (const base of [pdfDir, this.workspace.root]) {
      const candidate = path.resolve(base, file);
      if (await exists(candidate)) return candidate;
    }
    return undefined;
  }
}

export const SyncTeXServiceKey = serviceKey<SyncTeXService>('acadus.latex.syncTeX');
