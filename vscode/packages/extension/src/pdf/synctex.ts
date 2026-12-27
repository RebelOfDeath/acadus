import path from 'node:path';
import { parseViewBoxes, SyncTeXTrimmer, type FileSystem, type ProcessRunner } from '@acadus/core';
import type { PdfLocation, SourceLocation } from './PdfBackend';

/** Port of `SyncTeXService.kt`: the same CLI calls, the same parsing (core's `parseViewBoxes`), the same cache (MAN-62, XC-41). */

const INTEGER = /^[+-]?\d+$/;
const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

function toInt(text: string): number | undefined {
  const t = text.trim();
  return INTEGER.test(t) ? Number.parseInt(t, 10) : undefined;
}

function toDouble(text: string): number | undefined {
  const t = text.trim();
  return DECIMAL.test(t) ? Number.parseFloat(t) : undefined;
}

/** First complete `Page:`, `x:`, `y:`, `H:` group, as in `SyncTeXService.parseViewOutput`; `W:` is read too. */
export function parseViewOutput(output: string): PdfLocation | undefined {
  let page: number | undefined;
  let x: number | undefined;
  let y: number | undefined;
  let height: number | undefined;
  let width: number | undefined;
  for (const line of output.split(/\r\n|\r|\n/)) {
    if (line.startsWith('Page:')) page = toInt(line.slice(5));
    else if (line.startsWith('x:')) x = toDouble(line.slice(2));
    else if (line.startsWith('y:')) y = toDouble(line.slice(2));
    else if (line.startsWith('W:')) width = toDouble(line.slice(2));
    else if (line.startsWith('H:')) height = toDouble(line.slice(2));
    if (page !== undefined && x !== undefined && y !== undefined && height !== undefined) break;
  }
  if (page === undefined || x === undefined || y === undefined || height === undefined)
    return undefined;
  return width === undefined ? { page, x, y, height } : { page, x, y, height, width };
}

/** `Input:`, `Line:` and `Column:` of the first record of `synctex edit`; the path is left as printed. */
export function parseEditOutput(output: string): SourceLocation | undefined {
  let filePath: string | undefined;
  let line: number | undefined;
  let column: number | undefined;
  for (const text of output.split(/\r\n|\r|\n/)) {
    if (text.startsWith('Input:')) filePath = text.slice(6).trim();
    else if (text.startsWith('Line:')) line = toInt(text.slice(5));
    else if (text.startsWith('Column:')) column = toInt(text.slice(7));
    if (filePath !== undefined && line !== undefined && column !== undefined) break;
  }
  if (filePath === undefined || line === undefined) return undefined;
  return { filePath, line, column: column ?? 0 };
}

const AVAILABLE_TIMEOUT_MS = 5_000;
const LOOKUP_TIMEOUT_MS = 10_000;
export const FORWARD_CACHE_SIZE = 512;

export interface SyncTexOptions {
  runner: ProcessRunner;
  fs: FileSystem;
  /** Resolves a tool name to what to run, for example an absolute path under /Library/TeX/texbin. */
  tool: (name: string) => Promise<string>;
  /** The project root, to resolve a relative `Input:` path after the PDF's folder. */
  root: string;
}

/**
 * Looks positions up with the `synctex` command line tool. An unavailable `synctex` makes every lookup
 * return `undefined` without an error. A relative `Input:` path of `synctex edit` is read from the PDF's
 * folder first (where TeX ran), then from the project root.
 */
export class SyncTex {
  private available: Promise<boolean> | undefined;
  private readonly cache = new Map<string, PdfLocation>();
  /** Number of `synctex view` processes started, for tests of the request guards (XC-41). */
  viewRuns = 0;

  private readonly trimmer: SyncTeXTrimmer;

  constructor(private readonly o: SyncTexOptions) {
    this.trimmer = new SyncTeXTrimmer(o.fs);
  }

  /** `synctex help` once per session (5 s). Exit code 127 and a missing program mean unavailable (XC-41). */
  isAvailable(): Promise<boolean> {
    this.available ??= this.o
      .tool('synctex')
      .then((tool) => this.o.runner.run({ argv: [tool, 'help'], timeoutMs: AVAILABLE_TIMEOUT_MS }))
      .then((r) => r.startError === undefined && r.exitCode !== 127)
      .catch(() => false);
    return this.available;
  }

  /** The PDF position of `line` (1-based) in `texFile`; results are cached by file, line, column and PDF modification time. */
  async forward(
    texFile: string,
    line: number,
    pdf: string,
    column = 0,
  ): Promise<PdfLocation | undefined> {
    const mtime = (await this.o.fs.stat(pdf).catch(() => undefined))?.mtimeMs;
    if (mtime === undefined) return undefined;
    const key = `${texFile}\u0000${line}\u0000${column}\u0000${mtime}`;
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    const pdfDir = path.dirname(pdf);
    const rel = path.relative(pdfDir, texFile);
    const relPath =
      rel.length > 0 && !rel.startsWith('..') && !path.isAbsolute(rel)
        ? rel.split(path.sep).join('/')
        : texFile;
    const out =
      (await this.runView(line, column, relPath, pdf)) ??
      (relPath === texFile ? undefined : await this.runView(line, column, texFile, pdf));
    const first = out === undefined ? undefined : parseViewOutput(out);
    if (out === undefined || !first) return undefined;
    const boxes = await this.trimmer.trim(parseViewBoxes(out), texFile, line, pdf);
    const loc: PdfLocation = boxes.length > 0 ? { ...first, boxes } : first;
    this.cache.set(key, loc);
    if (this.cache.size > FORWARD_CACHE_SIZE) {
      const eldest = this.cache.keys().next();
      if (!eldest.done) this.cache.delete(eldest.value);
    }
    return loc;
  }

  /** The source position of the point (`xPt`, `yPt`) on `page` of `pdf`. */
  async inverse(
    page: number,
    xPt: number,
    yPt: number,
    pdf: string,
  ): Promise<SourceLocation | undefined> {
    const cwd = path.dirname(pdf);
    const tool = await this.o.tool('synctex');
    const r = await this.o.runner.run({
      argv: [tool, 'edit', '-o', `${page}:${xPt}:${yPt}:${path.basename(pdf)}`],
      cwd,
      timeoutMs: LOOKUP_TIMEOUT_MS,
    });
    if (r.startError || r.exitCode !== 0) return undefined;
    const loc = parseEditOutput(r.stdout);
    if (!loc) return undefined;
    const resolved = await this.resolveTexPath(loc.filePath, cwd);
    return { ...loc, filePath: resolved ?? loc.filePath };
  }

  private async runView(
    line: number,
    column: number,
    texPath: string,
    pdf: string,
  ): Promise<string | undefined> {
    this.viewRuns++;
    const tool = await this.o.tool('synctex');
    const r = await this.o.runner.run({
      argv: [tool, 'view', '-i', `${line}:${column}:${texPath}`, '-o', path.basename(pdf)],
      cwd: path.dirname(pdf),
      timeoutMs: LOOKUP_TIMEOUT_MS,
    });
    return !r.startError && r.exitCode === 0 && r.stdout.includes('Page:') ? r.stdout : undefined;
  }

  private async resolveTexPath(file: string, pdfDir: string): Promise<string | undefined> {
    const exists = async (p: string): Promise<boolean> =>
      (await this.o.fs.stat(p).catch(() => undefined)) !== undefined;
    if (path.isAbsolute(file)) return (await exists(file)) ? path.normalize(file) : undefined;
    for (const base of [pdfDir, this.o.root]) {
      const candidate = path.resolve(base, file);
      if (await exists(candidate)) return candidate;
    }
    return undefined;
  }
}
