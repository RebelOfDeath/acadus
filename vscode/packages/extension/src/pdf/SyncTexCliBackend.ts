import { createHash } from 'node:crypto';
import path from 'node:path';
import type { FileSystem, ProcessRunner } from '@acadus/core';
import { toOutcome } from './compileOutcome';
import {
  type CompileRun,
  type Disposable,
  type PdfBackend,
  type PdfBackendEvent,
  type PdfLocation,
  type SourceLocation,
  pdfPathFor,
} from './PdfBackend';
import { SyncTex } from './synctex';
import { includeClosure, resolveRoot } from './texRoot';

export interface CliBackendOptions {
  /** The folder this backend serves. */
  root: string;
  runner: ProcessRunner;
  fs: FileSystem;
  /** `acadus.latex.engine`: latexmk, pdflatex, xelatex or lualatex. */
  engine?: () => string;
  /** `acadus.latex.rootDocument`, relative to `root`; blank when unset. */
  rootDocument?: () => string;
  /** `acadus.executionTimeout` in seconds. */
  timeoutSeconds?: () => number;
  /** Folders searched for `latexmk` and `synctex` after `PATH` (the macOS Dock launch has a short PATH, risk R6). */
  extraToolDirs?: readonly string[];
  now?: () => number;
}

/** Where TeX Live puts its programs when VS Code was not started from a shell. */
export const DEFAULT_TOOL_DIRS: readonly string[] = [
  '/Library/TeX/texbin',
  '/usr/texbin',
  '/usr/local/bin',
  '/opt/homebrew/bin',
  '/usr/local/texlive/bin',
];

const DEFAULT_TIMEOUT_SECONDS = 600;

/** `latexmk` flags for an engine setting. An unknown value compiles as `latexmk` does by default. */
export function engineFlags(engine: string): string[] {
  switch (engine) {
    case 'xelatex':
      return ['-xelatex'];
    case 'lualatex':
      return ['-lualatex'];
    case 'pdflatex':
    case 'latexmk':
    default:
      return ['-pdf'];
  }
}

/**
 * {@link PdfBackend} over the `synctex` and `latexmk` programs, for a viewer that works before C3's services
 * are wired in. PDF currency compares modification times: a PDF is out of date when a source file in the root's
 * include closure is newer than the PDF and than the last compile this backend ran. C3's service compares a
 * SHA-256 of the inputs against `.acadus/latex-state.json`, which this does not touch.
 */
export class SyncTexCliBackend implements PdfBackend {
  readonly root: string;
  private readonly syncTex: SyncTex;
  private readonly listeners = new Set<(event: PdfBackendEvent) => void>();
  private readonly tools = new Map<string, Promise<string>>();
  private compiling = false;
  /** Start time of the last successful compile, per root document. */
  private readonly compiledAt = new Map<string, number>();
  private readonly now: () => number;

  constructor(private readonly o: CliBackendOptions) {
    this.root = o.root;
    this.now = o.now ?? Date.now;
    this.syncTex = new SyncTex({
      runner: o.runner,
      fs: o.fs,
      tool: (name) => this.tool(name),
      root: o.root,
    });
  }

  get isCompiling(): boolean {
    return this.compiling;
  }

  /** Number of `synctex view` processes started, for the request-guard tests. */
  get viewRuns(): number {
    return this.syncTex.viewRuns;
  }

  private tool(name: string): Promise<string> {
    let p = this.tools.get(name);
    if (!p) {
      p = this.o.runner
        .findExecutable(name, { extraDirs: this.o.extraToolDirs ?? DEFAULT_TOOL_DIRS })
        .then((found) => found ?? name);
      this.tools.set(name, p);
    }
    return p;
  }

  isSyncTexAvailable(): Promise<boolean> {
    return this.syncTex.isAvailable();
  }

  async isCompilerAvailable(): Promise<boolean> {
    const tool = await this.tool('latexmk');
    return (
      (await this.o.runner.findExecutable(tool, {
        extraDirs: this.o.extraToolDirs ?? DEFAULT_TOOL_DIRS,
      })) !== undefined
    );
  }

  findRoot(texPath: string, text?: string): Promise<string | undefined> {
    const configured = this.o.rootDocument?.().trim();
    return resolveRoot(
      this.o.fs,
      texPath,
      text,
      configured ? path.resolve(this.root, configured) : undefined,
    );
  }

  async rootForPdf(pdfPath: string): Promise<string | undefined> {
    const candidate = pdfPath.replace(/\.pdf$/i, '.tex');
    if ((await this.o.fs.stat(candidate).catch(() => undefined))?.type !== 'file') return undefined;
    return this.findRoot(candidate);
  }

  async forward(
    texPath: string,
    line: number,
    pdfPath: string,
    column = 0,
  ): Promise<PdfLocation | undefined> {
    return this.syncTex.forward(texPath, line, pdfPath, column);
  }

  async inverse(
    page: number,
    xPt: number,
    yPt: number,
    pdfPath: string,
  ): Promise<SourceLocation | undefined> {
    return this.syncTex.inverse(page, xPt, yPt, pdfPath);
  }

  async isPdfCurrent(pdfPath: string): Promise<boolean> {
    const root = await this.rootForPdf(pdfPath);
    if (root === undefined) return true;
    const pdf = await this.o.fs.stat(pdfPath).catch(() => undefined);
    if (pdf === undefined) return false;
    const baseline = Math.max(pdf.mtimeMs, this.compiledAt.get(root) ?? 0);
    for (const file of await includeClosure(this.o.fs, root)) {
      const stat = await this.o.fs.stat(file).catch(() => undefined);
      if (stat && stat.mtimeMs > baseline) return false;
    }
    return true;
  }

  async inputsHash(): Promise<string | undefined> {
    const root = await this.rootDocument();
    if (root === undefined) return undefined;
    const digest = createHash('sha256');
    for (const file of await includeClosure(this.o.fs, root)) {
      const stat = await this.o.fs.stat(file).catch(() => undefined);
      digest.update(`${file}\u0000${stat?.mtimeMs ?? 0}\u0000${stat?.size ?? 0}\n`);
    }
    return `mtime:${digest.digest('hex')}`;
  }

  async hasCompiledPdf(): Promise<boolean> {
    const root = await this.rootDocument();
    if (root === undefined) return true;
    return (await this.o.fs.stat(pdfPathFor(root)).catch(() => undefined)) !== undefined;
  }

  /** The root document of the project: the configured one, else the first `.tex` file with `\documentclass` in the root folder or `paper/`. */
  async rootDocument(): Promise<string | undefined> {
    const configured = this.o.rootDocument?.().trim();
    if (configured) {
      const abs = path.resolve(this.root, configured);
      if ((await this.o.fs.stat(abs).catch(() => undefined)) !== undefined) return abs;
    }
    for (const dir of [this.root, path.join(this.root, 'paper')]) {
      const names = (await this.o.fs.readDir(dir).catch(() => []))
        .map((e) => e.name)
        .filter((n) => n.endsWith('.tex'))
        .sort();
      for (const name of names) {
        const full = path.join(dir, name);
        const text = await this.o.fs.readText(full).catch(() => undefined);
        if (text !== undefined && /\\documentclass\b/.test(text)) return full;
      }
    }
    return undefined;
  }

  async compile(): Promise<CompileRun> {
    if (this.compiling) return { busy: true };
    this.compiling = true;
    const started = this.now();
    const root = await this.rootDocument();
    this.emit({ type: 'compileStarted', rootFile: root ?? '' });
    try {
      if (root === undefined) {
        const outcome = toOutcome(
          {
            exitCode: 1,
            signal: null,
            stdout: '',
            stderr: 'No root document found',
            stdoutTruncated: false,
            stderrTruncated: false,
            timedOut: false,
            cancelled: false,
            durationMs: 0,
          },
          this.root,
          0,
          undefined,
        );
        this.emit({
          type: 'compileFinished',
          rootFile: '',
          success: false,
          pdfPath: undefined,
          outcome,
        });
        return { busy: false, outcome, rootFile: undefined, pdfPath: undefined };
      }
      const cwd = path.dirname(root);
      const timeout = this.o.timeoutSeconds?.() ?? DEFAULT_TIMEOUT_SECONDS;
      const latexmk = await this.tool('latexmk');
      const result = await this.o.runner.run({
        argv: [
          latexmk,
          ...engineFlags(this.o.engine?.() ?? 'latexmk'),
          '-interaction=nonstopmode',
          '-file-line-error',
          '-synctex=1',
          path.basename(root),
        ],
        cwd,
        timeoutMs: timeout * 1000,
      });
      const logFile = path.join(cwd, `${path.basename(root).replace(/\.tex$/i, '')}.log`);
      const hasLog = (await this.o.fs.stat(logFile).catch(() => undefined)) !== undefined;
      const outcome = toOutcome(result, cwd, timeout, hasLog ? logFile : undefined);
      const pdf = pdfPathFor(root);
      const pdfExists = (await this.o.fs.stat(pdf).catch(() => undefined)) !== undefined;
      if (outcome.success) this.compiledAt.set(root, started);
      if (outcome.success) this.emit({ type: 'pdfStateChanged' });
      this.emit({
        type: 'compileFinished',
        rootFile: root,
        success: outcome.success,
        pdfPath: pdfExists ? pdf : undefined,
        outcome,
      });
      return { busy: false, outcome, rootFile: root, pdfPath: pdfExists ? pdf : undefined };
    } finally {
      this.compiling = false;
    }
  }

  onEvent(listener: (event: PdfBackendEvent) => void): Disposable {
    this.listeners.add(listener);
    return { dispose: () => void this.listeners.delete(listener) };
  }

  private emit(event: PdfBackendEvent): void {
    for (const l of [...this.listeners]) {
      try {
        l(event);
      } catch {
        /* a listener must not break the compile */
      }
    }
  }
}
