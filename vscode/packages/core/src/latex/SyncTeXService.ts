import path from 'node:path';
import { type AcadusWorkspace, serviceKey } from '../contracts';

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

  constructor(private readonly workspace: AcadusWorkspace) {}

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
    const location = parseViewOutput(output);
    if (!location) return undefined;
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
