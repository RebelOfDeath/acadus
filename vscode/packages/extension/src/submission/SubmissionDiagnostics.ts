import * as path from 'node:path';
import * as vscode from 'vscode';
import type { SubmissionReport } from '@acadus/core';

/**
 * The findings of the last submission check that have a file and a line, in the Problems panel. Every check
 * replaces the earlier entries.
 */
export class SubmissionDiagnostics implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection('Acadus submission');

  show(report: SubmissionReport): void {
    this.collection.clear();
    const byFile = new Map<string, vscode.Diagnostic[]>();
    for (const finding of report.findings) {
      if (finding.file === null || finding.line === null) continue;
      const line = Math.max(0, finding.line - 1);
      const diagnostic = new vscode.Diagnostic(
        new vscode.Range(line, 0, line, Number.MAX_SAFE_INTEGER),
        finding.message,
        finding.label === 'wrong'
          ? vscode.DiagnosticSeverity.Warning
          : vscode.DiagnosticSeverity.Information,
      );
      diagnostic.source = 'Acadus';
      diagnostic.code = finding.code;
      const file = path.resolve(report.project, finding.file);
      byFile.set(file, [...(byFile.get(file) ?? []), diagnostic]);
    }
    for (const [file, list] of byFile) this.collection.set(vscode.Uri.file(file), list);
  }

  dispose(): void {
    this.collection.dispose();
  }
}
