import * as vscode from 'vscode';
import type { AcadusWorkspace } from '@acadus/core';
import type { ViewsHost } from './host';

/**
 * The workspace the sidebar shows. With one project it is that one. With several (a multi-root window) it
 * follows the active editor: the project that contains the file in focus, and the last one while focus is on
 * something outside every project. The change event fires only when the choice changes.
 */
export class ActiveProject implements vscode.Disposable {
  private current: AcadusWorkspace | undefined;
  private readonly emitter = new vscode.EventEmitter<AcadusWorkspace | undefined>();
  private readonly subscriptions: vscode.Disposable[] = [];

  readonly onDidChange = this.emitter.event;

  constructor(private readonly workspaces: ViewsHost['workspaces']) {
    this.current = this.choose();
    this.subscriptions.push(
      workspaces.onDidChange(() => this.update()),
      vscode.window.onDidChangeActiveTextEditor(() => this.update()),
    );
  }

  get workspace(): AcadusWorkspace | undefined {
    return this.current;
  }

  /** The workspace of an editor URI, falling back to the current one. */
  private choose(): AcadusWorkspace | undefined {
    const list = this.workspaces.list();
    if (list.length === 0) return undefined;
    const uri = vscode.window.activeTextEditor?.document.uri;
    const fromEditor = uri ? this.workspaces.forUri(uri) : undefined;
    if (fromEditor) return fromEditor;
    if (this.current && list.includes(this.current)) return this.current;
    return list[0];
  }

  private update(): void {
    const next = this.choose();
    if (next === this.current) return;
    this.current = next;
    this.emitter.fire(next);
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
    this.emitter.dispose();
  }
}
