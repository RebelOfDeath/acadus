import * as vscode from 'vscode';
import type { PdfContext } from './context';
import type { CompileDiagnostic, CompileOutcome, CompileRun, PdfBackend } from './PdfBackend';
import { EDITOR_VIEW_TYPE } from './PdfEditorProvider';

/** The result notifications of the compile (XC-15, ACT-93) with the plugin's texts. */
export const COMPILE_TEXT = {
  success: 'LaTeX compiled successfully',
  progress: 'Compiling LaTeX manuscript…',
  failed: 'LaTeX compilation failed',
  openPdf: 'Open PDF',
  showLog: 'Show log',
  busy: 'A LaTeX compile is already running.',
  withErrors: (count: number): string =>
    `LaTeX compiled with errors${count > 1 ? ` (${count} errors)` : ''}, PDF updated`,
  errorsFallback: 'LaTeX errors (PDF still produced)',
} as const;

/** What the notification for an outcome says: severity, title, body and which buttons it has. */
export interface ResultMessage {
  level: 'info' | 'warning' | 'error';
  title: string;
  body: string | undefined;
  actions: ('openPdf' | 'showLog')[];
}

export function describeOutcome(outcome: CompileOutcome, hasPdf: boolean): ResultMessage {
  if (outcome.success && outcome.errorCount === 0) {
    return {
      level: 'info',
      title: COMPILE_TEXT.success,
      body: undefined,
      actions: hasPdf ? ['openPdf'] : [],
    };
  }
  if (outcome.success) {
    return {
      level: 'warning',
      title: COMPILE_TEXT.withErrors(outcome.errorCount),
      body: outcome.firstError ?? COMPILE_TEXT.errorsFallback,
      actions: hasPdf ? ['openPdf'] : [],
    };
  }
  return {
    level: 'error',
    title: COMPILE_TEXT.failed,
    body: outcome.summary,
    actions: ['showLog'],
  };
}

/**
 * `Acadus: Compile Manuscript` (decision L13) and the banner's Compile button: one compile at a time, a progress
 * display, one result notification at a time, errors with a line in the Problems panel, the log in an Output channel.
 */
export class CompileController implements vscode.Disposable {
  private readonly diagnostics = vscode.languages.createDiagnosticCollection('acadus-latex');
  private readonly output = vscode.window.createOutputChannel('Acadus: LaTeX');
  /** A result message is on screen and unanswered: a new result updates the status bar only. */
  private messageOpen = false;
  /** Folder of the last compile and its log, for `Show log`. */
  private readonly logs = new Map<string, string>();

  constructor(private readonly ctx: PdfContext) {}

  async compile(fsPath: string): Promise<CompileRun | undefined> {
    return this.compileWith(this.ctx.backends.forPath(fsPath));
  }

  async compileWith(backend: PdfBackend): Promise<CompileRun | undefined> {
    if (backend.isCompiling) {
      void vscode.window.setStatusBarMessage(COMPILE_TEXT.busy, 3000);
      return undefined;
    }
    const run = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: COMPILE_TEXT.progress,
        cancellable: false,
      },
      () => backend.compile(),
    );
    if (run.busy) {
      void vscode.window.setStatusBarMessage(COMPILE_TEXT.busy, 3000);
      return run;
    }
    this.report(run, backend.root);
    return run;
  }

  /** The result of a compile that another trigger started (automatic mode): the same display, without progress. */
  report(run: Extract<CompileRun, { busy: false }>, folder: string): void {
    const { outcome } = run;
    this.publishDiagnostics(outcome);
    if (!outcome.success) {
      this.output.appendLine(`--- LaTeX compile failed at ${new Date().toISOString()} ---`);
      this.output.appendLine(outcome.log);
    }
    if (outcome.logFile) this.logs.set(folder, outcome.logFile);
    const message = describeOutcome(outcome, run.pdfPath !== undefined);
    void vscode.window.setStatusBarMessage(message.title, 4000);
    if (this.messageOpen) return;
    this.messageOpen = true;
    const text = message.body ? `${message.title}: ${message.body}` : message.title;
    const buttons = message.actions.map((a) =>
      a === 'openPdf' ? COMPILE_TEXT.openPdf : COMPILE_TEXT.showLog,
    );
    const show =
      message.level === 'info'
        ? vscode.window.showInformationMessage
        : message.level === 'warning'
          ? vscode.window.showWarningMessage
          : vscode.window.showErrorMessage;
    void Promise.resolve(show(text, ...buttons))
      .then((choice) => {
        if (choice === COMPILE_TEXT.openPdf && run.pdfPath) return this.openPdf(run.pdfPath);
        if (choice === COMPILE_TEXT.showLog) return this.showLog(folder, run.pdfPath);
        return undefined;
      })
      .finally(() => {
        this.messageOpen = false;
      });
  }

  private publishDiagnostics(outcome: CompileOutcome): void {
    this.diagnostics.clear();
    const byFile = new Map<string, vscode.Diagnostic[]>();
    for (const d of outcome.diagnostics)
      byFile.set(d.file, [...(byFile.get(d.file) ?? []), toDiagnostic(d)]);
    for (const [file, list] of byFile) this.diagnostics.set(vscode.Uri.file(file), list);
  }

  async openPdf(pdfPath: string): Promise<void> {
    await vscode.commands.executeCommand(
      'vscode.openWith',
      vscode.Uri.file(pdfPath),
      EDITOR_VIEW_TYPE,
      vscode.ViewColumn.Beside,
    );
  }

  /** Opens `<root>.log` of the last compile of the folder that holds `fsPath`, else the Output channel. */
  async showLog(fsPath: string, pdfPath?: string): Promise<void> {
    const folder = this.ctx.backends.forPath(fsPath).root;
    const file =
      this.logs.get(folder) ?? (pdfPath ? pdfPath.replace(/\.pdf$/i, '.log') : undefined);
    if (file) {
      try {
        await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: true });
        return;
      } catch {
        /* the log does not exist: fall back to the channel */
      }
    }
    this.output.show(true);
  }

  dispose(): void {
    this.diagnostics.dispose();
    this.output.dispose();
  }
}

function toDiagnostic(d: CompileDiagnostic): vscode.Diagnostic {
  const line = Math.max(0, d.line - 1);
  const diagnostic = new vscode.Diagnostic(
    new vscode.Range(line, 0, line, Number.MAX_SAFE_INTEGER),
    d.message,
    d.severity === 'error' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning,
  );
  diagnostic.source = 'LaTeX';
  return diagnostic;
}
