/**
 * What the PDF viewer needs from the LaTeX services (workstream C3): root document, SyncTeX lookups, whether the
 * PDF is current, and compiling. C3's services have no port in `contracts/`, so the viewer codes against this
 * interface. `CoreLatexBackend` adapts `SyncTeXService`, `LaTeXProjectService` and `LaTeXPdfSyncService` for a
 * folder that Acadus tracks. `SyncTexCliBackend` runs the `synctex` and `latexmk` programs through
 * `ProcessRunner` and serves a folder that Acadus does not track.
 */

/** A place in the PDF: points from the page's top left, `height` is synctex's `H`, `width` its `W` when given. */
export interface PdfLocation {
  page: number;
  x: number;
  y: number;
  height: number;
  width?: number;
}

/** A place in a source file: `line` is 1-based, `column` 0-based (or synctex's -1). */
export interface SourceLocation {
  filePath: string;
  line: number;
  column: number;
}

/** An error or warning of the compile with a line (decision L13: errors go to the Problems panel). */
export interface CompileDiagnostic {
  file: string;
  line: number;
  severity: 'error' | 'warning';
  message: string;
}

/** The outcome of one compile, reduced to what the viewer and the notifications show. */
export interface CompileOutcome {
  /** A PDF was produced and nothing stopped the compile (C3: `compileSucceeded`). */
  success: boolean;
  /** The engine wrote a PDF, even if it logged errors (C3: `pdfProduced`). */
  pdfProduced: boolean;
  timedOut: boolean;
  cancelled: boolean;
  /** One line that says why a compile failed (C3: `failureSummary`). */
  summary: string;
  /** The text of the error card and of the Output channel (C3: `formatFailureLog`). */
  log: string;
  errorCount: number;
  firstError: string | undefined;
  /** Absolute path of `<root>.log`, when it exists. */
  logFile: string | undefined;
  diagnostics: CompileDiagnostic[];
}

/** A compile ran, or another compile was already running (single flight, XC-42). */
export type CompileRun =
  | { busy: true }
  | {
      busy: false;
      outcome: CompileOutcome;
      rootFile: string | undefined;
      pdfPath: string | undefined;
    };

export type PdfBackendEvent =
  | { type: 'compileStarted'; rootFile: string }
  | {
      type: 'compileFinished';
      rootFile: string;
      success: boolean;
      pdfPath: string | undefined;
      outcome: CompileOutcome;
    }
  | { type: 'pdfStateChanged' };

export interface Disposable {
  dispose(): void;
}

export interface PdfBackend {
  /** The folder this backend serves (a workspace folder). */
  readonly root: string;

  /** C3: `SyncTeXService.isAvailable`. False makes the sync features do nothing, without an error. */
  isSyncTexAvailable(): Promise<boolean>;

  /** Whether a LaTeX compiler can be started, so a startup compile can skip a machine without one (XC-51). C3: `LaTeXToolchainCheck`. */
  isCompilerAvailable(): Promise<boolean>;

  /** The manuscript's root document. C3: `LaTeXProjectService.findRootDocument`. */
  rootDocument(): Promise<string | undefined>;

  /** Root document of a `.tex` file, or undefined. C3: `LaTeXProjectService.resolveRootFor`, else `findRootDocument`. */
  findRoot(texPath: string, text?: string): Promise<string | undefined>;

  /** The root document whose PDF is `pdfPath`, or undefined when the PDF is not a manuscript PDF. */
  rootForPdf(pdfPath: string): Promise<string | undefined>;

  /** C3: `SyncTeXService.forward`. */
  forward(
    texPath: string,
    line: number,
    pdfPath: string,
    column?: number,
  ): Promise<PdfLocation | undefined>;

  /** C3: `SyncTeXService.inverse`. `filePath` is made absolute when it could be resolved. */
  inverse(
    page: number,
    xPt: number,
    yPt: number,
    pdfPath: string,
  ): Promise<SourceLocation | undefined>;

  /** Whether `pdfPath` matches the sources; true for a PDF that is not a manuscript PDF. C3: `LaTeXPdfSyncService.isPdfCurrent` for the root PDF. */
  isPdfCurrent(pdfPath: string): Promise<boolean>;

  /** A digest of the compile inputs, to show a notification once per distinct state. C3: `computeCompileInputsHash`. */
  inputsHash(): Promise<string | undefined>;

  /** True when the root document has a PDF, or when there is no manuscript. C3: `hasCompiledPdf`. */
  hasCompiledPdf(): Promise<boolean>;

  /** Compile the manuscript, one at a time. C3: `LaTeXPdfSyncService.compile`. */
  compile(): Promise<CompileRun>;

  /** Whether a compile is running. */
  readonly isCompiling: boolean;

  /** Where the viewer last was in a PDF, mirrored into core's view state service (MAN-59). Optional. */
  recordView?(pdfPath: string, page: number, yPt: number): void;

  /**
   * A compile input (`.tex` or `.sty` file) was saved: do what the PDF sync mode asks (XC-16, ACT-92). Optional:
   * a folder that Acadus does not track has no sync mode. C3: `LaTeXPdfSyncService.onInputChanged`.
   */
  inputChanged?(): Promise<void>;

  /** Compile when the root document has no PDF next to it (XC-51). Optional. C3: `compileIfPdfMissing`. */
  compileIfPdfMissing?(): Promise<void>;

  /** Compile start and end, and changes to the PDF's currency. C3: the `compileStarted`, `compileFinished` and `pdfStateChanged` events. */
  onEvent(listener: (event: PdfBackendEvent) => void): Disposable;
}

/** The `.pdf` next to a root document: `<folder>/<base name>.pdf`. */
export function pdfPathFor(rootTex: string): string {
  const slash = Math.max(rootTex.lastIndexOf('/'), rootTex.lastIndexOf('\\'));
  const dir = rootTex.slice(0, slash + 1);
  const base = rootTex.slice(slash + 1).replace(/\.tex$/i, '');
  return `${dir}${base}.pdf`;
}
