import * as vscode from 'vscode';
import type { BackendProvider } from '../../../src/pdf/context';
import { COMPILE_TEXT, describeOutcome } from './compileMessages';
import type {
  CompileDiagnostic,
  CompileOutcome,
  CompileRun,
  PdfBackend,
  PdfBackendEvent,
} from '../../../src/pdf/PdfBackend';
import { EDITOR_VIEW_TYPE } from '../../../src/pdf/PdfEditorProvider';

/**
 * Test host only. The product's `acadus.compile` is the shell's (`src/latex/handlers.ts`, with the result notification and Problems
 * entries of `src/latex/CompileReporter.ts`); the test host has no shell, so this stands in for them: it runs the backend's
 * compile and shows the result in the same way. `Acadus: Compile Manuscript` and the banner's Compile button: one compile at a time, a progress
 * display, one result notification at a time, errors with a line in the Problems panel, the log in an Output channel.
 * Compiles that another trigger starts (the automatic PDF sync mode, the startup compile) end in a
 * `compileFinished` event, which {@link reportEvent} shows the same way, with what the event carries.
 */
export class CompileController implements vscode.Disposable {
  private readonly diagnostics = vscode.languages.createDiagnosticCollection('acadus-latex');
  private readonly output = vscode.window.createOutputChannel('Acadus: LaTeX');
  /** A result message is on screen and unanswered: a new result updates the status bar only. */
  private messageOpen = false;
  /** Folders with a compile that this controller started: their `compileFinished` event is shown by `compileWith`. */
  private readonly manual = new Set<string>();
  /** Folder of the last compile and its log, for `Show log`. */
  private readonly logs = new Map<string, string>();

  constructor(private readonly backends: BackendProvider) {}

  async compile(fsPath: string): Promise<CompileRun | undefined> {
    return this.compileWith(this.backends.forPath(fsPath));
  }

  async compileWith(backend: PdfBackend): Promise<CompileRun | undefined> {
    if (backend.isCompiling) {
      void vscode.window.setStatusBarMessage(COMPILE_TEXT.busy, 3000);
      return undefined;
    }
    this.manual.add(backend.root);
    try {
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
      this.report(run.outcome, run.pdfPath, backend.root);
      return run;
    } finally {
      this.manual.delete(backend.root);
    }
  }

  /** The end of a compile that this controller did not start. Compiles it started are shown by `compileWith`. */
  reportEvent(folder: string, e: PdfBackendEvent): void {
    if (e.type !== 'compileFinished' || this.manual.has(folder)) return;
    this.report(e.outcome, e.pdfPath, folder);
  }

  private report(outcome: CompileOutcome, pdfPath: string | undefined, folder: string): void {
    this.publishDiagnostics(outcome);
    if (!outcome.success) {
      this.output.appendLine(`--- LaTeX compile failed at ${new Date().toISOString()} ---`);
      this.output.appendLine(outcome.log);
    }
    if (outcome.logFile) this.logs.set(folder, outcome.logFile);
    const message = describeOutcome(outcome, pdfPath !== undefined);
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
        if (choice === COMPILE_TEXT.openPdf && pdfPath) return this.openPdf(pdfPath);
        if (choice === COMPILE_TEXT.showLog) return this.showLog(folder, pdfPath);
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
    const folder = this.backends.forPath(fsPath).root;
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
