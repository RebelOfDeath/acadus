import * as vscode from 'vscode';
import { compileSucceeded } from '@acadus/core';
import type { AcadusWorkspace, CompilationResult, Disposable } from '@acadus/core';
import type { Notifications } from '../notifications';
import type { WorkspaceManager } from '../workspaces/WorkspaceManager';
import { type FileProblem, groupDiagnostics, logPathOf } from './compileDiagnostics';
import type { CompileHub } from './CompileHub';
import { shouldNotifyFailure } from './compileToast';

/**
 * Shows what a compile produced: LaTeX errors and warnings with a known line in the Problems panel
 * (decision L13), and the result notification (MAN-47). The diagnostics come from the compile result, the
 * notification from the `compileFinished` event, which also fires for the automatic compiles of the PDF sync.
 * Each compile replaces the earlier diagnostics of its workspace.
 */
export class CompileReporter implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection('Acadus LaTeX');
  private readonly byWorkspace = new Map<string, vscode.Uri[]>();
  private readonly subscriptions: Disposable[] = [];
  private readonly attached = new Map<AcadusWorkspace, Disposable>();

  constructor(
    private readonly hub: CompileHub,
    workspaces: WorkspaceManager,
    private readonly notifications: Notifications,
    /** Whether a PDF viewer of this PDF is visible: its error card then says what a failure toast would. */
    private readonly viewerVisible: (pdfPath: string | null) => Promise<boolean> = () =>
      Promise.resolve(false),
  ) {
    this.subscriptions.push(
      hub.onResult((workspace, result) => {
        // A folder that is no Acadus project compiles too; it is followed from its first compile.
        this.attach(workspace);
        this.setDiagnostics(workspace, result);
      }),
    );
    for (const workspace of workspaces.list()) this.attach(workspace);
    const change = workspaces.onDidChange((event) => {
      for (const workspace of event.added) this.attach(workspace);
      for (const workspace of event.removed) this.detach(workspace);
    });
    this.subscriptions.push({
      dispose: () => {
        change.dispose();
      },
    });
  }

  private attach(workspace: AcadusWorkspace): void {
    if (this.attached.has(workspace)) return;
    this.attached.set(
      workspace,
      workspace.platform.events.on('compileFinished', (event) => {
        const result = this.hub.lastResult(workspace);
        if (!result) return;
        void this.report(result, event.pdfPath ?? null, logPathOf(event.rootFile));
      }),
    );
  }

  /**
   * The result notification. A failure is shown by the error card of a visible PDF viewer, so the toast is left out then;
   * the Problems entries stay either way.
   */
  private async report(
    result: CompilationResult,
    pdfPath: string | null,
    logPath: string | null,
  ): Promise<void> {
    const visible = await this.viewerVisible(pdfPath).catch(() => false);
    if (!shouldNotifyFailure(compileSucceeded(result), visible)) return;
    await this.notifications.compileResult(result, { pdfPath, logPath });
  }

  private detach(workspace: AcadusWorkspace): void {
    this.attached.get(workspace)?.dispose();
    this.attached.delete(workspace);
    this.clear(workspace.root);
  }

  private clear(root: string): void {
    for (const uri of this.byWorkspace.get(root) ?? []) this.collection.delete(uri);
    this.byWorkspace.delete(root);
  }

  private setDiagnostics(workspace: AcadusWorkspace, result: CompilationResult): void {
    this.clear(workspace.root);
    const uris: vscode.Uri[] = [];
    for (const [file, problems] of groupDiagnostics(result.diagnostics)) {
      const uri = vscode.Uri.file(file);
      this.collection.set(uri, problems.map(toDiagnostic));
      uris.push(uri);
    }
    this.byWorkspace.set(workspace.root, uris);
  }

  /** The files that have diagnostics from the last compile of a workspace, for tests. */
  filesWithDiagnostics(workspace: AcadusWorkspace): string[] {
    return (this.byWorkspace.get(workspace.root) ?? []).map((uri) => uri.fsPath);
  }

  dispose(): void {
    for (const subscription of this.subscriptions.splice(0)) subscription.dispose();
    for (const subscription of this.attached.values()) subscription.dispose();
    this.attached.clear();
    this.collection.dispose();
  }
}

function toDiagnostic(problem: FileProblem): vscode.Diagnostic {
  const line = problem.line - 1;
  const diagnostic = new vscode.Diagnostic(
    new vscode.Range(line, 0, line, Number.MAX_SAFE_INTEGER),
    problem.message,
    problem.severity === 'error'
      ? vscode.DiagnosticSeverity.Error
      : vscode.DiagnosticSeverity.Warning,
  );
  diagnostic.source = 'Acadus LaTeX';
  return diagnostic;
}
