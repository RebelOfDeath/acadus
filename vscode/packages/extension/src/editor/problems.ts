import * as vscode from 'vscode';
import { type EditorEnv, isTexDocument } from './env';
import { problemsFor, ruleProblemsFor } from './model';

/** The wait after the last edit before the diagnostics of a document are computed again. */
export const PROBLEMS_DEBOUNCE_MS = 250;

export const DIAGNOSTIC_SOURCE = 'Acadus';

/**
 * The warnings of the stale artifact inspection (MAN-25) and the superseded result inspection (MAN-26) as
 * diagnostics of the open `.tex` files, collection `acadus`. They follow the model's snapshots and the edits
 * of the document, after a wait, and are removed when a document closes.
 */
export class BindingDiagnostics implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection('acadus');
  private readonly subscriptions: vscode.Disposable[] = [];
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(private readonly env: EditorEnv) {
    this.subscriptions.push(
      vscode.workspace.onDidOpenTextDocument((document) => this.update(document)),
      vscode.workspace.onDidChangeTextDocument((event) => this.schedule(event.document)),
      vscode.workspace.onDidCloseTextDocument((document) => {
        clearTimeout(this.timers.get(document.uri.toString()));
        this.timers.delete(document.uri.toString());
        this.collection.delete(document.uri);
      }),
      env.onDidChangeModel(() => this.updateAll()),
    );
    this.updateAll();
  }

  private schedule(document: vscode.TextDocument): void {
    if (!isTexDocument(document)) return;
    const key = document.uri.toString();
    clearTimeout(this.timers.get(key));
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        this.update(document);
      }, PROBLEMS_DEBOUNCE_MS),
    );
  }

  private updateAll(): void {
    for (const document of vscode.workspace.textDocuments) this.update(document);
  }

  /** Compute the diagnostics of a document now. */
  update(document: vscode.TextDocument): void {
    if (!isTexDocument(document) || document.isClosed) return;
    const snapshot = this.env.snapshotOf(document);
    if (!snapshot) {
      this.collection.delete(document.uri);
      return;
    }
    const diagnostics = problemsFor(this.env.spansOf(document), snapshot).map((problem) => {
      const diagnostic = new vscode.Diagnostic(
        this.env.rangeOf(document, problem.span),
        problem.message,
        vscode.DiagnosticSeverity.Warning,
      );
      diagnostic.source = DIAGNOSTIC_SOURCE;
      diagnostic.code = problem.code;
      return diagnostic;
    });
    for (const problem of ruleProblemsFor(document.getText(), snapshot)) {
      const diagnostic = new vscode.Diagnostic(
        new vscode.Range(document.positionAt(problem.start), document.positionAt(problem.end)),
        problem.message,
        problem.severity === 'warning'
          ? vscode.DiagnosticSeverity.Warning
          : vscode.DiagnosticSeverity.Information,
      );
      diagnostic.source = DIAGNOSTIC_SOURCE;
      diagnostic.code = problem.code;
      diagnostics.push(diagnostic);
    }
    this.collection.set(document.uri, diagnostics);
  }

  /** The diagnostics now shown for a document, for tests. */
  diagnosticsOf(uri: vscode.Uri): readonly vscode.Diagnostic[] {
    return this.collection.get(uri) ?? [];
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    for (const subscription of this.subscriptions.splice(0)) subscription.dispose();
    this.collection.dispose();
  }
}
