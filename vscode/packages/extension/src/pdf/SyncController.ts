import * as vscode from 'vscode';
import type { PdfContext } from './context';
import type { CompileController } from './CompileController';
import { OUT_OF_DATE_TEXT, decideSyncAction } from './PdfSyncPolicy';
import { pdfPathFor, type PdfBackend } from './PdfBackend';

const CHECK_DELAY_MS = 500;

/**
 * The triggers around a compile: a saved `.tex` or `.sty` file re-checks the banner and the PDF sync mode (XC-16),
 * propagation calls `onValuesWritten`, and activation compiles when the PDF is missing (XC-51).
 */
export class SyncController implements vscode.Disposable {
  private readonly lastNotified = new Map<string, string>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly subscription: vscode.Disposable;

  constructor(
    private readonly ctx: PdfContext,
    private readonly compiler: CompileController,
  ) {
    this.subscription = vscode.workspace.onDidSaveTextDocument((doc) => {
      if (doc.uri.scheme !== 'file' || !/\.(tex|sty)$/i.test(doc.fileName)) return;
      this.scheduleCheck(this.ctx.backends.forPath(doc.uri.fsPath));
    });
  }

  /** Called after propagation wrote the values file. */
  onValuesWritten(folder: string): void {
    this.scheduleCheck(this.ctx.backends.forFolder(folder));
  }

  private scheduleCheck(backend: PdfBackend): void {
    const key = backend.root;
    clearTimeout(this.timers.get(key));
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        void this.check(backend);
      }, CHECK_DELAY_MS),
    );
  }

  /** Banner first, then what the mode asks for. */
  async check(backend: PdfBackend): Promise<void> {
    for (const s of [...this.ctx.sessions]) {
      if (this.ctx.backends.forPath(s.pdfPath) === backend) void s.refreshStale();
    }
    const mode = this.ctx.settings.pdfSyncMode(backend.root);
    if (mode === 'off') return;
    const hash = await backend.inputsHash();
    const root = await backend.rootDocument();
    const current = root === undefined ? true : await backend.isPdfCurrent(pdfPathFor(root));
    const action = decideSyncAction(mode, current, hash, this.lastNotified.get(backend.root));
    if (action === 'compile') {
      await this.compiler.compileWith(backend);
    } else if (action === 'notify' && hash !== undefined) {
      this.lastNotified.set(backend.root, hash);
      void this.offerCompile(backend);
    }
  }

  private async offerCompile(backend: PdfBackend): Promise<void> {
    const choice = await vscode.window.showInformationMessage(
      `${OUT_OF_DATE_TEXT.title}. ${OUT_OF_DATE_TEXT.detail}`,
      OUT_OF_DATE_TEXT.compileNow,
      OUT_OF_DATE_TEXT.always,
    );
    if (choice === OUT_OF_DATE_TEXT.always)
      await this.ctx.settings.setPdfSyncMode(backend.root, 'auto');
    if (choice === OUT_OF_DATE_TEXT.compileNow || choice === OUT_OF_DATE_TEXT.always)
      await this.compiler.compileWith(backend);
  }

  /** XC-51: with a LaTeX root and no PDF next to it, compile once, quietly. Skipped when no compiler is installed. */
  async compileIfPdfMissing(folder: string): Promise<boolean> {
    const backend = this.ctx.backends.forFolder(folder);
    if (await backend.hasCompiledPdf()) return false;
    if (!(await backend.isCompilerAvailable())) {
      this.ctx.log.info('No LaTeX compiler found: skipping the startup compile.');
      return false;
    }
    await this.compiler.compileWith(backend);
    return true;
  }

  dispose(): void {
    this.subscription.dispose();
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}
