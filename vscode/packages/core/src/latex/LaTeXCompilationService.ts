import path from 'node:path';
import {
  type AcadusWorkspace,
  type Operation,
  type ProcessResult,
  PropagationServiceKey,
  resolveSettings,
  serviceKey,
} from '../contracts';
import { BiberThinCopy, pathWithFirst } from './BiberThinCopy';
import { type CompilationResult, failedCompileResult } from './CompilationResult';
import {
  type BibliographyBackendFailure,
  bibliographyFailureMessage,
  diagnoseBibliography,
} from './LaTeXBibliographyBackend';
import { parseLogDiagnostics } from './LaTeXLogDiagnostics';
import { type LaTeXLogEntry, parseLatexLog } from './LaTeXLogParser';
import { LaTeXProjectServiceKey } from './LaTeXProjectService';
import { type LaTeXEngine, LaTeXToolchainCheck } from './LaTeXToolchainCheck';
import { stripTexSuffix } from './paths';

const STY_FILES: readonly string[] = ['acadus.sty', 'acadus-values.sty'];
const STALE_CACHE_PHRASE = 'gave an error in previous invocation';
/** A `.blg` older than the run start by more than this is from an earlier run and is not blamed. */
const BLG_SLACK_MS = 1_000;

interface RawCompileOutput {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  cancelled: boolean;
}

function firstTenLinesVersion(content: string): string {
  return (
    content
      .split(/\r\n|\r|\n/)
      .slice(0, 10)
      .find((line) => line.includes('ProvidesPackage') || line.includes('Version')) ?? ''
  );
}

export interface LaTeXCompilationOptions {
  biberThinCopy?: BiberThinCopy;
  toolchain?: LaTeXToolchainCheck;
}

/**
 * Compiles the root document with the configured engine. Kotlin: `LaTeXCompilationService`.
 *
 * Differences from Kotlin (PORT_NOTES, MAN-39): cancelling stops latexmk and its children, and a time
 * limit is reported as its own condition (`timedOut`).
 */
export class LaTeXCompilationService {
  private readonly biber: BiberThinCopy;
  private readonly toolchain: LaTeXToolchainCheck;

  constructor(
    private readonly workspace: AcadusWorkspace,
    options: LaTeXCompilationOptions = {},
  ) {
    const { fs, process, env } = workspace.platform;
    this.biber = options.biberThinCopy ?? new BiberThinCopy({ fs, process, env });
    this.toolchain = options.toolchain ?? new LaTeXToolchainCheck(process);
  }

  /** Compile the root document. The result of "no root document" is a failed result, not an exception. */
  async compile(operation: Operation): Promise<CompilationResult> {
    const root = await this.workspace.get(LaTeXProjectServiceKey).findRootDocument();
    if (root === undefined) return failedCompileResult('No root document found');
    return await this.compileFile(path.basename(root), path.dirname(root), operation);
  }

  /** The command and arguments for `engine`. Kotlin: `buildCommandLine`, whose availability check is {@link engineAvailable}. */
  buildCommandLine(engine: LaTeXEngine, rootFileName: string): string[] {
    switch (engine) {
      // -synctex=1 for SyncTeX support; latexmk forwards it to the underlying engine.
      case 'latexmk':
        return ['latexmk', '-pdf', '-interaction=nonstopmode', '-synctex=1', rootFileName];
      case 'pdflatex':
      case 'xelatex':
      case 'lualatex':
        return [engine, '-interaction=nonstopmode', '-synctex=1', '-file-line-error', rootFileName];
    }
  }

  async engineAvailable(engine: LaTeXEngine): Promise<boolean> {
    return (await this.toolchain.validate(engine)).found;
  }

  async compileFile(
    rootFileName: string,
    workDir: string,
    operation: Operation,
  ): Promise<CompilationResult> {
    const { settings, clock, log } = this.workspace.platform;
    const engine = settings.get('acadus.latex.engine');
    const argv = this.buildCommandLine(engine, rootFileName);
    if (!(await this.engineAvailable(engine))) return failedCompileResult('LaTeX engine not found');
    const rootFile = path.join(workDir, rootFileName);

    // Ensure acadus.sty (and its acadus-values.sty alias) are in the working directory before the engine
    // runs, so a user only needs \usepackage{acadus}.
    for (const sty of STY_FILES) await this.ensureStyPresent(workDir, sty);

    // Ensure the generated values file exists before compiling. Covers outputs that exist on disk (scripts
    // run outside Acadus) while propagation never wrote the file, which would leave every
    // \acadusvalue{...} unresolved for the whole compile.
    try {
      await this.workspace.tryGet(PropagationServiceKey)?.ensureValuesFileWritten();
    } catch (error) {
      log.warn(
        `Could not write the generated values file before compiling: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    operation.progress.report({ message: `Compiling ${rootFileName}...` });

    const resolved = resolveSettings((key) => settings.get(key));
    const timeoutSeconds = resolved.executionTimeoutSeconds;
    const startedAt = clock.now();
    const basePath = this.workspace.platform.env.getEnv('PATH');

    // A thin biber made after an earlier lipo failure (see BiberThinCopy) is used from the start.
    const existingThinBiber =
      engine === 'latexmk' ? await this.biber.existingCopy(basePath) : undefined;
    let routedDir = existingThinBiber;

    const run = (): Promise<RawCompileOutput> =>
      this.runProcess(
        argv,
        workDir,
        routedDir === undefined ? undefined : pathWithFirst(routedDir, basePath),
        timeoutSeconds,
        operation,
      );

    let result = await run();
    if (result.cancelled) return this.stopped(result, rootFile, timeoutSeconds);

    // latexmk caches the error state of a failed run in .fdb_latexmk. On the next invocation it says
    // "Nothing to do" and replays the error without running the engine (exit code 12). Wipe the cached
    // state and run once more so the engine actually runs.
    if (result.exitCode !== 0 && !result.timedOut && result.stdout.includes(STALE_CACHE_PHRASE)) {
      operation.progress.report({ message: 'Clearing stale build cache and recompiling…' });
      await this.clearLatexmkCache(workDir, rootFileName);
      result = await run();
      if (result.cancelled) return this.stopped(result, rootFile, timeoutSeconds);
    }

    let bibliography = await this.diagnoseBibliographyOf(result, workDir, rootFileName, startedAt);
    let workaroundNote: string | undefined;

    // TeX Live's universal macOS biber cannot unpack itself with Xcode 27's lipo. Make a thin copy, route
    // latexmk to it, and run once more from a clean latexmk state.
    if (
      bibliography?.lipoSelfExtraction &&
      engine === 'latexmk' &&
      existingThinBiber === undefined
    ) {
      operation.progress.report({
        message: 'Biber could not start; compiling with a thin copy of it…',
      });
      const outcome = await this.biber.prepare(basePath);
      if (outcome.kind === 'ready') {
        log.info(`biber failed to self-extract; running latexmk again with ${outcome.dir}/biber`);
        routedDir = outcome.dir;
        await this.clearLatexmkCache(workDir, rootFileName);
        const rerunStartedAt = clock.now();
        result = await run();
        if (result.cancelled) return this.stopped(result, rootFile, timeoutSeconds);
        bibliography = await this.diagnoseBibliographyOf(
          result,
          workDir,
          rootFileName,
          rerunStartedAt,
        );
      } else {
        workaroundNote = `Acadus could not work around it: ${outcome.reason}.`;
      }
    }

    const bibliographyMessage = bibliography
      ? [bibliographyFailureMessage(bibliography), workaroundNote]
          .filter((p) => p !== undefined)
          .join(' ')
      : undefined;
    const logContent = await this.readLogFile(workDir, rootFileName);
    const logEntries: LaTeXLogEntry[] = logContent === null ? [] : parseLatexLog(logContent);
    const entries: LaTeXLogEntry[] = bibliographyMessage
      ? [{ severity: 'ERROR', message: bibliographyMessage }, ...logEntries]
      : logEntries;
    const { fs } = this.workspace.platform;
    const diagnostics =
      logContent === null
        ? []
        : await parseLogDiagnostics(logContent, {
            fs,
            workDir,
            rootFile,
            inProject: (absolute) => this.workspace.relativeOf(absolute) !== undefined,
          });

    return {
      exitCode: result.exitCode,
      logEntries: entries,
      stdout: result.stdout,
      stderr: result.stderr,
      durationMs: result.durationMs,
      bibliographyFailure: bibliographyMessage ?? null,
      timedOut: result.timedOut,
      cancelled: false,
      timeoutSeconds: result.timedOut ? timeoutSeconds : undefined,
      rootFile,
      diagnostics,
    };
  }

  /** The result of a compile that the caller cancelled: the process tree is gone and there is nothing to read. */
  private stopped(
    raw: RawCompileOutput,
    rootFile: string,
    timeoutSeconds: number,
  ): CompilationResult {
    return {
      exitCode: raw.exitCode,
      logEntries: [],
      stdout: raw.stdout,
      stderr: raw.stderr,
      durationMs: raw.durationMs,
      bibliographyFailure: null,
      timedOut: false,
      cancelled: true,
      timeoutSeconds,
      rootFile,
      diagnostics: [],
    };
  }

  /** The run's biber or bibtex failure, reading the `.blg` only if this run wrote it (biber that never starts leaves none). */
  private async diagnoseBibliographyOf(
    result: RawCompileOutput,
    workDir: string,
    rootFileName: string,
    startedAt: number,
  ): Promise<BibliographyBackendFailure | undefined> {
    const { fs } = this.workspace.platform;
    const blgFile = path.join(workDir, `${stripTexSuffix(rootFileName)}.blg`);
    let blg: string | null = null;
    const stat = await fs.stat(blgFile).catch(() => undefined);
    if (stat?.type === 'file' && stat.mtimeMs >= startedAt - BLG_SLACK_MS) {
      blg = await fs.readText(blgFile).catch(() => null);
    }
    return diagnoseBibliography(`${result.stdout}\n${result.stderr}`, blg);
  }

  private async runProcess(
    argv: readonly string[],
    workDir: string,
    path_: string | undefined,
    timeoutSeconds: number,
    operation: Operation,
  ): Promise<RawCompileOutput> {
    const runner = this.workspace.platform.process;
    const result: ProcessResult = await runner.run({
      argv,
      cwd: workDir,
      env: path_ === undefined ? undefined : { PATH: path_ },
      timeoutMs: timeoutSeconds * 1000,
      token: operation.token,
    });
    if (result.startError) {
      this.workspace.platform.log.warn(`LaTeX compilation failed: ${result.startError.message}`);
      return {
        exitCode: 1,
        stdout: '',
        stderr: `Compilation failed: ${result.startError.message}`,
        durationMs: result.durationMs,
        timedOut: false,
        cancelled: false,
      };
    }
    return {
      exitCode: result.exitCode ?? -1,
      stdout: result.stdout,
      stderr: result.stderr,
      durationMs: result.durationMs,
      timedOut: result.timedOut,
      cancelled: result.cancelled,
    };
  }

  private async clearLatexmkCache(workDir: string, rootFileName: string): Promise<void> {
    const base = stripTexSuffix(rootFileName);
    for (const ext of ['fdb_latexmk', 'fls']) {
      await this.workspace.platform.fs
        .remove(path.join(workDir, `${base}.${ext}`), { force: true })
        .catch(() => undefined);
    }
  }

  private async readLogFile(workDir: string, rootFileName: string): Promise<string | null> {
    const file = path.join(workDir, `${stripTexSuffix(rootFileName)}.log`);
    return await this.workspace.platform.fs.readText(file).catch(() => null);
  }

  /**
   * Copy `styFileName` from the bundled resources into `workDir` when it is absent or outdated, so users can
   * write `\usepackage{acadus}` (or the older `\usepackage{acadus-values}`) without copying the file. The
   * first of the first 10 lines that contains `ProvidesPackage` or `Version` decides: any difference in it
   * overwrites the copy. A failure is logged and never stops the compile.
   */
  async ensureStyPresent(workDir: string, styFileName: string): Promise<void> {
    const { fs, resources, log } = this.workspace.platform;
    try {
      const bundled = await resources.readText(`latex/${styFileName}`);
      const target = path.join(workDir, styFileName);
      const onDisk = await fs.readText(target).catch(() => undefined);
      if (onDisk !== undefined && firstTenLinesVersion(onDisk) === firstTenLinesVersion(bundled))
        return;
      await fs.writeFileAtomic(target, bundled);
    } catch (error) {
      log.warn(
        `Could not ensure ${styFileName} is present in ${workDir}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

export const LaTeXCompilationServiceKey = serviceKey<LaTeXCompilationService>(
  'acadus.latex.compilation',
);
