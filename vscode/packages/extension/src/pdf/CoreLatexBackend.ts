import path from 'node:path';
import {
  type AcadusWorkspace,
  type LaTeXEngine,
  LaTeXPdfSyncServiceKey,
  LaTeXPdfViewStateServiceKey,
  LaTeXProjectServiceKey,
  LaTeXToolchainCheck,
  SyncTeXServiceKey,
  compileErrors,
  compileSucceeded,
  failureSummary,
  formatFailureLog,
  pdfProduced,
  type CompilationResult,
  NO_OPERATION,
} from '@acadus/core';
import {
  type CompileDiagnostic,
  type CompileOutcome,
  type CompileRun,
  type Disposable,
  type PdfBackend,
  type PdfBackendEvent,
  type PdfLocation,
  type SourceLocation,
  pdfPathFor,
} from './PdfBackend';

/**
 * {@link PdfBackend} over C3's services for a folder that Acadus tracks: `SyncTeXService` for the lookups,
 * `LaTeXProjectService` for the root document, `LaTeXPdfSyncService` for the PDF currency (the SHA-256 of the
 * inputs against `.acadus/latex-state.json`) and the single-flight compile, `LaTeXPdfViewStateService` for the
 * last view of a PDF, and the `compileStarted`, `compileFinished` and `pdfStateChanged` events of the bus.
 */
export class CoreLatexBackend implements PdfBackend {
  readonly root: string;

  constructor(private readonly workspace: AcadusWorkspace) {
    this.root = workspace.root;
  }

  private get sync() {
    return this.workspace.get(LaTeXPdfSyncServiceKey);
  }

  private get project() {
    return this.workspace.get(LaTeXProjectServiceKey);
  }

  get isCompiling(): boolean {
    return this.sync.isCompiling;
  }

  isSyncTexAvailable(): Promise<boolean> {
    return this.workspace.get(SyncTeXServiceKey).isAvailable();
  }

  async isCompilerAvailable(): Promise<boolean> {
    const engine: LaTeXEngine = this.workspace.platform.settings.get('acadus.latex.engine');
    const result = await new LaTeXToolchainCheck(this.workspace.platform.process).validate(engine);
    return result.found;
  }

  rootDocument(): Promise<string | undefined> {
    return this.project.findRootDocument();
  }

  findRoot(texPath: string): Promise<string | undefined> {
    return this.project.resolveRootFor(texPath);
  }

  /**
   * The root document whose PDF is `pdfPath`. Paths are compared by real path: SyncTeX output and the editor
   * can name `/private/tmp/x` and `/tmp/x` for one file on macOS.
   */
  async rootForPdf(pdfPath: string): Promise<string | undefined> {
    const root = await this.project.findRootDocument();
    if (root === undefined) return undefined;
    return (await this.samePath(pdfPathFor(root), pdfPath)) ? root : undefined;
  }

  async forward(texPath: string, line: number, pdfPath: string): Promise<PdfLocation | undefined> {
    return this.workspace.get(SyncTeXServiceKey).forward(texPath, line, pdfPath);
  }

  async inverse(
    page: number,
    xPt: number,
    yPt: number,
    pdfPath: string,
  ): Promise<SourceLocation | undefined> {
    return this.workspace.get(SyncTeXServiceKey).inverse(page, xPt, yPt, pdfPath);
  }

  async isPdfCurrent(pdfPath: string): Promise<boolean> {
    if ((await this.rootForPdf(pdfPath)) === undefined) return true;
    return this.sync.isPdfCurrent();
  }

  inputsHash(): Promise<string | undefined> {
    return this.sync.computeCompileInputsHash();
  }

  hasCompiledPdf(): Promise<boolean> {
    return this.sync.hasCompiledPdf();
  }

  async compile(): Promise<CompileRun> {
    const run = await this.sync.compile(NO_OPERATION);
    if (run.busy) return { busy: true };
    const rootFile = run.result.rootFile;
    const pdfPath = await this.sync.rootPdf();
    return { busy: false, outcome: outcomeOf(run.result, this.workspace.root), rootFile, pdfPath };
  }

  inputChanged(): Promise<void> {
    return this.sync.onInputChanged();
  }

  compileIfPdfMissing(): Promise<void> {
    return this.sync.compileIfPdfMissing();
  }

  recordView(pdfPath: string, page: number, yPt: number): void {
    this.workspace.get(LaTeXPdfViewStateServiceKey).record(pdfPath, page, yPt);
  }

  onEvent(listener: (event: PdfBackendEvent) => void): Disposable {
    const { events } = this.workspace.platform;
    const subscriptions = [
      events.on('compileStarted', (e) =>
        listener({ type: 'compileStarted', rootFile: e.rootFile }),
      ),
      events.on('compileFinished', (e) =>
        listener({
          type: 'compileFinished',
          rootFile: e.rootFile,
          success: e.success,
          pdfPath: e.pdfPath ?? undefined,
          outcome: outcomeOfEvent(e),
        }),
      ),
      events.on('pdfStateChanged', () => listener({ type: 'pdfStateChanged' })),
      // Propagation writes the values file the compile reads: the PDF may now be out of date (MAN-55).
      events.on('propagationCompleted', () => listener({ type: 'pdfStateChanged' })),
    ];
    return { dispose: () => subscriptions.forEach((s) => s.dispose()) };
  }

  private async samePath(a: string, b: string): Promise<boolean> {
    if (path.resolve(a) === path.resolve(b)) return true;
    const { fs } = this.workspace.platform;
    const [ra, rb] = await Promise.all([
      fs.realpath(a).catch(() => path.resolve(a)),
      fs.realpath(b).catch(() => path.resolve(b)),
    ]);
    return ra === rb;
  }
}

/** The viewer's reduced view of a core compile result. */
export function outcomeOf(result: CompilationResult, root: string): CompileOutcome {
  const diagnostics: CompileDiagnostic[] = (result.diagnostics ?? []).map((d) => ({
    file: path.resolve(root, d.file),
    line: d.line,
    severity: d.severity,
    message: d.message,
  }));
  const errors = compileErrors(result);
  const first = errors[0];
  const success = compileSucceeded(result);
  return {
    success,
    pdfProduced: pdfProduced(result),
    timedOut: result.timedOut === true,
    cancelled: result.cancelled === true,
    summary: success ? '' : failureSummary(result),
    log: formatFailureLog(result),
    errorCount: errors.length,
    firstError: first
      ? `${first.line === null || first.line === undefined ? '' : `Line ${first.line}: `}${first.message}`
      : undefined,
    logFile: undefined,
    diagnostics,
  };
}

/**
 * The outcome that a `compileFinished` event allows: success, and on failure the log text, whose first line after
 * `Errors:` names the first error. Compiles that another trigger started (automatic mode) have nothing more.
 */
export function outcomeOfEvent(e: {
  success: boolean;
  pdfPath?: string | null;
  log?: string;
}): CompileOutcome {
  const log = e.log ?? '';
  const firstLine = /^Line (\d+): (.+)$/m.exec(log);
  const summary = e.success
    ? ''
    : firstLine
      ? `Line ${firstLine[1]}: ${firstLine[2]}`
      : 'LaTeX did not produce a PDF; open the log for details.';
  return {
    success: e.success,
    pdfProduced: e.success || (e.pdfPath ?? null) !== null,
    timedOut: false,
    cancelled: false,
    summary,
    log,
    errorCount: firstLine ? 1 : 0,
    firstError: firstLine ? `Line ${firstLine[1]}: ${firstLine[2]}` : undefined,
    logFile: undefined,
    diagnostics: [],
  };
}
