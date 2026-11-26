import * as vscode from 'vscode';
import { computeDiagnostics, type DiagnosticSpec } from '../model/diagnostics';
import type { ProjectHub } from '../ProjectHub';

/** The name of the diagnostic collection. Owned by the Issues view; E2's editor diagnostics use their own. */
export const DIAGNOSTICS_NAME = 'acadus.issues';

function toDiagnostic(spec: DiagnosticSpec): vscode.Diagnostic {
  const range = new vscode.Range(
    spec.start.line,
    spec.start.character,
    spec.end.line,
    spec.end.character,
  );
  const diagnostic = new vscode.Diagnostic(
    range,
    spec.message,
    spec.severity === 'error' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning,
  );
  diagnostic.source = 'Acadus';
  diagnostic.code = spec.code;
  return diagnostic;
}

/**
 * Publishes the issues to the Problems panel (parity item PRV-35): errors for manifest problems and for ids that
 * the manifest does not declare, warnings for the bindings of stale artifacts. Rebuilt from each snapshot of the
 * project; an answer that arrives after a newer snapshot started is dropped.
 */
export class IssuesDiagnostics implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection(DIAGNOSTICS_NAME);
  private readonly subscriptions: vscode.Disposable[] = [];
  private run = 0;

  constructor(private readonly hub: ProjectHub) {
    this.subscriptions.push(
      hub.onDidChangeSnapshot(() => void this.update()),
      hub.onDidChangeProject(() => void this.update()),
    );
    void this.update();
  }

  private async update(): Promise<void> {
    const mine = ++this.run;
    const context = this.hub.context;
    if (!context) {
      this.collection.clear();
      return;
    }
    const { workspace, model } = context;
    const byFile = await computeDiagnostics(model.snapshot, async (path) => {
      try {
        return await workspace.platform.documents.readText(workspace.resolve(path));
      } catch {
        return undefined;
      }
    });
    if (mine !== this.run) return;
    this.collection.clear();
    for (const [file, specs] of byFile) {
      this.collection.set(vscode.Uri.file(workspace.resolve(file)), specs.map(toDiagnostic));
    }
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
    this.collection.dispose();
  }
}
