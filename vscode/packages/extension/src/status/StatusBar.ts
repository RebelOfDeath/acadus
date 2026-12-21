import * as vscode from 'vscode';
import { StalenessDetectorKey, type AcadusWorkspace, type Disposable } from '@acadus/core';
import type { WorkspaceManager } from '../workspaces/WorkspaceManager';
import { StatusModel } from './statusModel';

/**
 * The status bar item that shows the project's state. It follows the workspace events of every tracked
 * folder and redraws on each one; there is no timer.
 */
export class StatusBar implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem(
    'acadus.status',
    vscode.StatusBarAlignment.Left,
    50,
  );
  private readonly model = new StatusModel();
  private readonly subscriptions = new Map<string, Disposable[]>();
  private readonly managerSubscription: vscode.Disposable;

  constructor(private readonly workspaces: WorkspaceManager) {
    this.item.name = 'Acadus';
    this.item.command = 'acadus.overview';
    for (const workspace of workspaces.list()) this.attach(workspace);
    this.managerSubscription = workspaces.onDidChange((change) => {
      for (const workspace of change.removed) this.detach(workspace);
      for (const workspace of change.added) this.attach(workspace);
    });
    this.render();
  }

  private attach(workspace: AcadusWorkspace): void {
    if (this.subscriptions.has(workspace.root)) return;
    const { events } = workspace.platform;
    const root = workspace.root;
    this.model.addFolder(root, workspace.name);
    this.subscriptions.set(root, [
      events.on('stalenessUpdated', ({ statuses }) => {
        this.model.setStale(root, statuses.length);
        this.render();
      }),
      // A full staleness pass (at startup, after the graph was rebuilt or values were propagated) raises
      // no `stalenessUpdated`; read its result, so the item does not say "up to date" next to a stale badge.
      events.on('graphRebuilt', () => this.readStale(workspace)),
      events.on('propagationCompleted', () => this.readStale(workspace)),
      events.on('runStarted', ({ runId }) => {
        this.model.runStarted(root, runId);
        this.render();
      }),
      events.on('runFinished', ({ runId }) => {
        this.model.runFinished(root, runId);
        this.render();
      }),
    ]);
    this.readStale(workspace);
    this.render();
  }

  private readStale(workspace: AcadusWorkspace): void {
    if (!workspace.has(StalenessDetectorKey)) return;
    workspace
      .get(StalenessDetectorKey)
      .allStale()
      .then((statuses) => {
        if (!this.subscriptions.has(workspace.root)) return;
        this.model.setStale(workspace.root, statuses.length);
        this.render();
      })
      .catch(() => undefined);
  }

  private detach(workspace: AcadusWorkspace): void {
    for (const subscription of this.subscriptions.get(workspace.root) ?? []) subscription.dispose();
    this.subscriptions.delete(workspace.root);
    this.model.removeFolder(workspace.root);
    this.render();
  }

  private render(): void {
    const view = this.model.view();
    if (!view.visible) {
      this.item.hide();
      return;
    }
    this.item.text = view.text;
    this.item.tooltip = view.tooltip;
    this.item.backgroundColor =
      view.severity === 'warning'
        ? new vscode.ThemeColor('statusBarItem.warningBackground')
        : undefined;
    this.item.show();
  }

  /** What the item shows now, for tests. */
  current(): { text: string; tooltip: string; visible: boolean } {
    const view = this.model.view();
    return { text: view.text, tooltip: view.tooltip, visible: view.visible };
  }

  dispose(): void {
    this.managerSubscription.dispose();
    for (const subscriptions of this.subscriptions.values()) {
      for (const subscription of subscriptions) subscription.dispose();
    }
    this.subscriptions.clear();
    this.item.dispose();
  }
}
