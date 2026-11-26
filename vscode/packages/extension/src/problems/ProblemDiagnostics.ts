import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  type Disposable,
  MANIFEST_PATH,
  ProvenanceGraphServiceKey,
} from '@acadus/core';
import { diagnosticsForProblems } from './problemEntries';

/**
 * Shows the problems of the graph and the manifest in the Problems panel, on `.acadus/manifest.yaml` at the
 * line they are about (in addition to the notification, XC-04). It updates after every graph rebuild and
 * replaces the earlier entries of the workspace, so a fixed problem disappears.
 */
export class ProblemDiagnostics implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection('Acadus manifest');
  private readonly byWorkspace = new Map<string, vscode.Uri[]>();
  private readonly subscriptions = new Map<string, Disposable>();

  /** Follow the graph rebuilds of a workspace. */
  attach(workspace: AcadusWorkspace): void {
    if (this.subscriptions.has(workspace.root)) return;
    this.subscriptions.set(
      workspace.root,
      workspace.platform.events.on('graphRebuilt', () => {
        void this.update(workspace).catch((error: unknown) => {
          workspace.platform.log.warn(
            `Could not update the problem diagnostics: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
      }),
    );
  }

  async update(workspace: AcadusWorkspace): Promise<void> {
    const graph = workspace.tryGet(ProvenanceGraphServiceKey);
    if (!graph || workspace.isDisposed) return;
    const { documents } = workspace.platform;
    const located = await diagnosticsForProblems(
      workspace.root,
      workspace.resolve(MANIFEST_PATH),
      graph.problems(),
      (file) => documents.readText(file),
    );
    this.clear(workspace.root);
    const uris: vscode.Uri[] = [];
    for (const [file, problems] of located) {
      const uri = vscode.Uri.file(file);
      this.collection.set(
        uri,
        problems.map((problem) => {
          const diagnostic = new vscode.Diagnostic(
            new vscode.Range(problem.line, 0, problem.line, Number.MAX_SAFE_INTEGER),
            problem.message,
            vscode.DiagnosticSeverity.Error,
          );
          diagnostic.source = 'Acadus';
          diagnostic.code = 'manifest-problem';
          return diagnostic;
        }),
      );
      uris.push(uri);
    }
    this.byWorkspace.set(workspace.root, uris);
  }

  private clear(root: string): void {
    for (const uri of this.byWorkspace.get(root) ?? []) this.collection.delete(uri);
    this.byWorkspace.delete(root);
  }

  detach(workspace: AcadusWorkspace): void {
    this.subscriptions.get(workspace.root)?.dispose();
    this.subscriptions.delete(workspace.root);
    this.clear(workspace.root);
  }

  dispose(): void {
    for (const subscription of this.subscriptions.values()) subscription.dispose();
    this.subscriptions.clear();
    this.collection.dispose();
  }
}
