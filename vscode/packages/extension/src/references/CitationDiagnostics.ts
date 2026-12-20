import * as vscode from 'vscode';
import type { LocatedCitationProblem } from './citationProblems';

/**
 * The problems of the last citation check, in the Problems panel on the lines of the `.bib` file they are
 * about. Every check replaces the earlier entries, so a fixed entry disappears with the next check.
 */
export class CitationDiagnostics implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection('Acadus citations');

  /** Replace what the panel shows with `problems` of `file`. */
  show(file: string, problems: readonly LocatedCitationProblem[]): void {
    this.collection.clear();
    if (problems.length === 0) return;
    this.collection.set(
      vscode.Uri.file(file),
      problems.map((problem) => {
        const diagnostic = new vscode.Diagnostic(
          new vscode.Range(problem.line, 0, problem.line, Number.MAX_SAFE_INTEGER),
          problem.message,
          vscode.DiagnosticSeverity.Warning,
        );
        diagnostic.source = 'Acadus';
        diagnostic.code =
          problem.entry.status === 'not_found' ? 'citation-not-found' : 'citation-mismatch';
        return diagnostic;
      }),
    );
  }

  dispose(): void {
    this.collection.dispose();
  }
}
