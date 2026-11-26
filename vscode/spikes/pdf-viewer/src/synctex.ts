import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';

/** Port of SyncTeXService.kt: same CLI calls, same parsing, same cache. */

export interface PdfLocation {
  page: number;
  x: number;
  y: number;
  height: number;
  /** Width of the box (the `W:` line). The plugin ignores it; the viewer uses it to limit the highlight to one column. */
  width?: number;
}

export interface SourceLocation {
  filePath: string;
  line: number;
  column: number;
}

export interface ExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
  /** Set when the binary could not be started (ENOENT) or the timeout killed it. */
  error?: string;
}

export type Exec = (cmd: string, args: string[], opts: { cwd: string; timeoutMs: number }) => Promise<ExecResult>;

export const nodeExec: Exec = (cmd, args, { cwd, timeoutMs }) =>
  new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        const code = typeof (err as NodeJS.ErrnoException).code === 'number' ? ((err as NodeJS.ErrnoException).code as unknown as number) : null;
        resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), error: err.message });
      } else {
        resolve({ code: 0, stdout: String(stdout), stderr: String(stderr) });
      }
    });
  });

/** First complete Page/x/y/H group, as in SyncTeXService.parseViewOutput (the first record wins). */
export function parseViewOutput(output: string): PdfLocation | null {
  let page: number | undefined;
  let x: number | undefined;
  let y: number | undefined;
  let height: number | undefined;
  let width: number | undefined;
  for (const raw of output.split(/\r?\n/)) {
    const line = raw;
    if (line.startsWith('Page:')) page = toInt(line.slice(5));
    else if (line.startsWith('x:')) x = toNum(line.slice(2));
    else if (line.startsWith('y:')) y = toNum(line.slice(2));
    else if (line.startsWith('W:')) width = toNum(line.slice(2));
    else if (line.startsWith('H:')) height = toNum(line.slice(2));
    if (page !== undefined && x !== undefined && y !== undefined && height !== undefined) break;
  }
  if (page === undefined || x === undefined || y === undefined || height === undefined) return null;
  return width === undefined ? { page, x, y, height } : { page, x, y, height, width };
}

/** Input/Line/Column of the first record of `synctex edit`; the path is left as printed. */
export function parseEditOutput(output: string): SourceLocation | null {
  let filePath: string | undefined;
  let line: number | undefined;
  let column: number | undefined;
  for (const l of output.split(/\r?\n/)) {
    if (l.startsWith('Input:')) filePath = l.slice(6).trim();
    else if (l.startsWith('Line:')) line = toInt(l.slice(5));
    else if (l.startsWith('Column:')) column = toInt(l.slice(7));
    if (filePath !== undefined && line !== undefined && column !== undefined) break;
  }
  if (filePath === undefined || line === undefined) return null;
  return { filePath, line, column: column ?? 0 };
}

function toInt(s: string): number | undefined {
  const t = s.trim();
  return /^[+-]?\d+$/.test(t) ? Number(t) : undefined;
}

function toNum(s: string): number | undefined {
  const t = s.trim();
  if (t === '' || !Number.isFinite(Number(t))) return undefined;
  return Number(t);
}

/**
 * synctex prints the Input path as recorded at compile time: `./chapters/ch03.tex`, `chapters/ch03.tex`
 * or absolute. Resolve it against the compile directory (the PDF's directory), then against the extra
 * roots, and return the first that exists.
 */
export async function resolveTexPath(input: string, compileDir: string, extraRoots: string[] = []): Promise<string | null> {
  const candidates: string[] = [];
  if (path.isAbsolute(input)) candidates.push(path.normalize(input));
  else for (const root of [compileDir, ...extraRoots]) candidates.push(path.resolve(root, input));
  for (const c of candidates) {
    try {
      await fs.access(c);
      return c;
    } catch {
      /* try next */
    }
  }
  return null;
}

export class SyncTeX {
  private availability: boolean | undefined;
  private readonly forwardCache = new Map<string, PdfLocation>();

  constructor(
    private readonly exec: Exec = nodeExec,
    private readonly binary = 'synctex',
    private readonly cacheSize = 512,
  ) {}

  async isAvailable(): Promise<boolean> {
    if (this.availability !== undefined) return this.availability;
    const r = await this.exec(this.binary, ['help'], { cwd: process.cwd(), timeoutMs: 5000 });
    // The plugin treats exit code 127 as missing; in Node a missing binary is an ENOENT error with no exit code.
    this.availability = !(r.code === 127 || (r.error !== undefined && r.code === null && /ENOENT/.test(r.error)));
    return this.availability;
  }

  async forward(texPath: string, line: number, pdfPath: string, column = 0): Promise<PdfLocation | null> {
    let mtime = 0;
    try {
      mtime = (await fs.stat(pdfPath)).mtimeMs;
    } catch {
      return null;
    }
    const key = `${texPath}\u0000${line}\u0000${column}\u0000${mtime}`;
    const hit = this.forwardCache.get(key);
    if (hit) {
      this.forwardCache.delete(key);
      this.forwardCache.set(key, hit);
      return hit;
    }
    const pdfDir = path.dirname(pdfPath);
    // synctex expects the tex path as seen at compile time (compile-dir-relative).
    const rel = path.relative(pdfDir, texPath);
    const relPath = rel.startsWith('..') || path.isAbsolute(rel) ? texPath : rel.split(path.sep).join('/');
    const out = (await this.runView(line, column, relPath, pdfPath)) ?? (await this.runView(line, column, texPath, pdfPath));
    const loc = out ? parseViewOutput(out) : null;
    if (!loc) return null;
    this.forwardCache.set(key, loc);
    if (this.forwardCache.size > this.cacheSize) {
      const eldest = this.forwardCache.keys().next().value;
      if (eldest !== undefined) this.forwardCache.delete(eldest);
    }
    return loc;
  }

  async inverse(page: number, xPt: number, yPt: number, pdfPath: string): Promise<SourceLocation | null> {
    const cwd = path.dirname(pdfPath);
    const r = await this.exec(this.binary, ['edit', '-o', `${page}:${xPt}:${yPt}:${path.basename(pdfPath)}`], { cwd, timeoutMs: 10_000 });
    if (r.code !== 0) return null;
    const loc = parseEditOutput(r.stdout);
    if (!loc) return null;
    const resolved = await resolveTexPath(loc.filePath, cwd);
    return { ...loc, filePath: resolved ?? loc.filePath };
  }

  private async runView(line: number, column: number, texPath: string, pdfPath: string): Promise<string | null> {
    const r = await this.exec(this.binary, ['view', '-i', `${line}:${column}:${texPath}`, '-o', path.basename(pdfPath)], {
      cwd: path.dirname(pdfPath),
      timeoutMs: 10_000,
    });
    return r.code === 0 && r.stdout.includes('Page:') ? r.stdout : null;
  }
}
