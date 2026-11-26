import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { AcadusWorkspace, Trajectory } from '@acadus/core';
import { makeNonce, pageHtml } from '../../views/html';
import type { AcadusShell } from '../../shell/AcadusShell';
import { TrajectoryController } from './TrajectoryController';
import { type TrajectoryFlowEnvironment, openTrajectoryTarget, showIdeaTrajectory } from './flows';
import { panelTitle } from './state';

export const TRAJECTORY_VIEW_TYPE = 'acadus.trajectory';

interface OpenPanel {
  readonly key: string;
  readonly ideaId: string;
  readonly panel: vscode.WebviewPanel;
  readonly controller: TrajectoryController;
}

/**
 * The trajectory panels of the window (parity items IDX-30 and IDX-31): one per idea and folder, shown in the
 * editor area. Showing an idea that already has a panel updates and focuses it. The page is discarded while the
 * panel is hidden and filled again from the host when it is shown.
 */
export class TrajectoryPanels implements vscode.Disposable {
  private readonly open = new Map<string, OpenPanel>();
  private readonly serializer: vscode.Disposable;

  constructor(
    private readonly shell: AcadusShell,
    private readonly environment: (workspace: AcadusWorkspace) => TrajectoryFlowEnvironment,
  ) {
    this.serializer = vscode.window.registerWebviewPanelSerializer(TRAJECTORY_VIEW_TYPE, {
      deserializeWebviewPanel: async (panel, state: unknown) => {
        const restore = restoreOf(state);
        const workspace = restore
          ? this.shell.workspaces.list().find((candidate) => candidate.root === restore.root)
          : undefined;
        if (!restore || !workspace) {
          panel.dispose();
          return;
        }
        const trajectory = await showIdeaTrajectory(
          {
            ...this.environment(workspace),
            showTrajectory: () => undefined,
          },
          restore.ideaId,
        );
        if (trajectory) this.bind(workspace, panel, trajectory);
        else panel.dispose();
      },
    });
  }

  private key(workspace: AcadusWorkspace, ideaId: string): string {
    return `${workspace.root}\n${ideaId}`;
  }

  /** Show `trajectory` in the panel of its idea: a new panel, or the open one updated and brought forward. */
  show(workspace: AcadusWorkspace, trajectory: Trajectory): void {
    const existing = this.open.get(this.key(workspace, trajectory.ideaId));
    if (existing) {
      existing.controller.update(trajectory);
      existing.panel.title = panelTitle(trajectory.ideaId);
      existing.panel.reveal(undefined, false);
      return;
    }
    const root = vscode.Uri.joinPath(this.shell.context.extensionUri, 'media', 'webview');
    const panel = vscode.window.createWebviewPanel(
      TRAJECTORY_VIEW_TYPE,
      panelTitle(trajectory.ideaId),
      { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
      { enableScripts: true, retainContextWhenHidden: false, localResourceRoots: [root] },
    );
    this.bind(workspace, panel, trajectory);
  }

  private bind(
    workspace: AcadusWorkspace,
    panel: vscode.WebviewPanel,
    trajectory: Trajectory,
  ): void {
    const root = vscode.Uri.joinPath(this.shell.context.extensionUri, 'media', 'webview');
    panel.webview.options = { enableScripts: true, localResourceRoots: [root] };
    panel.title = panelTitle(trajectory.ideaId);
    panel.webview.html = pageHtml({
      cspSource: panel.webview.cspSource,
      nonce: makeNonce((n) => randomBytes(n)),
      scriptUri: panel.webview
        .asWebviewUri(vscode.Uri.joinPath(root, 'trajectory', 'trajectory.entry.js'))
        .toString(),
      styleUri: panel.webview
        .asWebviewUri(vscode.Uri.joinPath(root, 'trajectory', 'trajectory.entry.css'))
        .toString(),
      title: panel.title,
    });
    const env = this.environment(workspace);
    const key = this.key(workspace, trajectory.ideaId);
    const controller = new TrajectoryController(
      panel.webview,
      {
        log: this.shell.log,
        execute: (id, args) => vscode.commands.executeCommand(id, ...args),
      },
      trajectory,
      workspace.root,
      {
        open: (target) => openTrajectoryTarget(env, target),
        reload: (ideaId) => showIdeaTrajectory(env, ideaId),
        choose: (targets) =>
          workspace.platform.prompts.pick(
            targets.map((target) => ({ value: target, label: target.label })),
            { title: 'Open' },
          ),
      },
    ).start();
    controller.setVisible(panel.visible);
    const tab: OpenPanel = { key, ideaId: trajectory.ideaId, panel, controller };
    this.open.set(key, tab);
    panel.onDidChangeViewState((event) => controller.setVisible(event.webviewPanel.visible));
    panel.onDidDispose(() => {
      this.open.delete(key);
      controller.dispose();
    });
  }

  /** The controller of the panel of `ideaId`; the one in focus when several folders have one. */
  controllerFor(ideaId: string): TrajectoryController | undefined {
    const panels = [...this.open.values()].filter((p) => p.ideaId === ideaId);
    return (panels.find((p) => p.panel.active) ?? panels[0])?.controller;
  }

  openCount(): number {
    return this.open.size;
  }

  dispose(): void {
    this.serializer.dispose();
    for (const tab of [...this.open.values()]) tab.panel.dispose();
    this.open.clear();
  }
}

function restoreOf(state: unknown): { root: string; ideaId: string } | undefined {
  if (typeof state !== 'object' || state === null) return undefined;
  const restore = (state as { restore?: unknown }).restore;
  if (typeof restore !== 'object' || restore === null) return undefined;
  const { root, ideaId } = restore as { root?: unknown; ideaId?: unknown };
  return typeof root === 'string' && typeof ideaId === 'string' ? { root, ideaId } : undefined;
}
