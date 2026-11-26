import * as vscode from 'vscode';
import type { AcadusWorkspace } from '@acadus/core';
import type { AcadusShell } from '../shell/AcadusShell';
import { EditorModel } from './EditorModel';
import type { EditorSnapshot } from './model';
import { type BindingSpan, scanBindings } from './scan';

/** The documents the binding features apply to: `.tex` files on disk (parity item MAN-32). */
export const TEX_SELECTOR: vscode.DocumentSelector = [
  { language: 'latex', scheme: 'file' },
  { language: 'tex', scheme: 'file' },
  { pattern: '**/*.tex', scheme: 'file' },
];

export function isTexDocument(document: vscode.TextDocument): boolean {
  return document.uri.scheme === 'file' && /\.tex$/i.test(document.uri.fsPath);
}

/** What the providers of the editor share: the shell, one model per workspace, and a cache of scans. */
export class EditorEnv implements vscode.Disposable {
  private readonly models = new Map<AcadusWorkspace, EditorModel>();
  private readonly scans = new Map<string, { version: number; spans: BindingSpan[] }>();
  private readonly changed = new vscode.EventEmitter<AcadusWorkspace>();
  private readonly subscriptions: vscode.Disposable[] = [];

  /** Fires with the workspace whose model published a new snapshot. */
  readonly onDidChangeModel = this.changed.event;

  constructor(readonly shell: AcadusShell) {
    this.subscriptions.push(
      shell.workspaces.onDidChange(({ removed }) => {
        for (const workspace of removed) this.drop(workspace);
      }),
      vscode.workspace.onDidCloseTextDocument((document) => {
        this.scans.delete(document.uri.toString());
      }),
    );
  }

  private drop(workspace: AcadusWorkspace): void {
    this.models.get(workspace)?.dispose();
    this.models.delete(workspace);
  }

  /** The model of a workspace, created on first use. It stays empty until {@link start} runs for the workspace. */
  modelOf(workspace: AcadusWorkspace): EditorModel {
    let model = this.models.get(workspace);
    if (!model) {
      model = new EditorModel(workspace);
      model.onDidChange(() => this.changed.fire(workspace));
      this.models.set(workspace, model);
    }
    return model;
  }

  /** The startup step of a workspace: compute the first snapshot, after the graph and the staleness exist. */
  start(workspace: AcadusWorkspace): Promise<void> {
    return this.modelOf(workspace).start();
  }

  /** The tracked workspace that holds a file, if there is one. */
  workspaceOf(uri: vscode.Uri): AcadusWorkspace | undefined {
    return this.shell.workspaces.forUri(uri);
  }

  /** The snapshot of the workspace that holds the document, or `undefined` outside tracked folders. */
  snapshotOf(document: vscode.TextDocument): EditorSnapshot | undefined {
    const workspace = this.workspaceOf(document.uri);
    return workspace ? this.modelOf(workspace).snapshot() : undefined;
  }

  /** The bindings of a document at its current version. Parsed once per version. */
  spansOf(document: vscode.TextDocument): BindingSpan[] {
    const key = document.uri.toString();
    const cached = this.scans.get(key);
    if (cached?.version === document.version) return cached.spans;
    const spans = scanBindings(document.getText());
    this.scans.set(key, { version: document.version, spans });
    return spans;
  }

  rangeOf(document: vscode.TextDocument, span: BindingSpan): vscode.Range {
    return new vscode.Range(document.positionAt(span.start), document.positionAt(span.end));
  }

  dispose(): void {
    for (const subscription of this.subscriptions.splice(0)) subscription.dispose();
    for (const model of this.models.values()) model.dispose();
    this.models.clear();
    this.changed.dispose();
  }
}
