import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { AcadusWorkspace, HostedKb } from '@acadus/core';
import { KnowledgeBaseServiceKey } from '@acadus/core';
import { makeNonce } from '../views/html';
import type { ControllerEnvironment } from '../views/ViewController';
import type { AcadusShell } from '../shell/AcadusShell';
import { KbTabController, type KbTabPorts } from './KbTabController';
import { kbTabHtml } from './page';
import { tabKey, tabTitle, themeOfKind } from './tabModel';

/** The view type of the panel. The `editor/title` buttons of the contributions match it (`activeWebviewPanelId`). */
export const KB_VIEW_TYPE = 'acadus.knowledgeBase';

interface OpenTab {
  readonly key: string;
  readonly panel: vscode.WebviewPanel;
  readonly controller: KbTabController;
}

/**
 * The knowledge base tabs of the window (parity item KB-34). One tab per knowledge base: the project's own local
 * one for each folder, and one per hosted address. Opening again focuses the tab and moves it to the route. The
 * tab is not a file, is never restored when the window reloads (no serializer is registered), and keeps its page
 * alive while hidden, since the page is a live web application with running jobs.
 */
export class KnowledgeBaseTabs implements vscode.Disposable {
  private readonly tabs = new Map<string, OpenTab>();
  private active: OpenTab | undefined;

  constructor(private readonly shell: AcadusShell) {}

  /** Open the tab for `hosted` (or the project's own) at `route`, or focus the open one and move it there. */
  async open(workspace: AcadusWorkspace, route = '', hosted?: HostedKb): Promise<void> {
    const target = hosted ?? workspace.get(KnowledgeBaseServiceKey).defaultHosted();
    const key = tabKey(workspace.root, target);
    const existing = this.tabs.get(key);
    if (existing) {
      existing.panel.reveal(undefined, false);
      existing.controller.navigate(route);
      return;
    }
    this.create(workspace, key, target, route);
  }

  /** The tab the person is looking at, or the most recent one. Reload and Open in Browser act on it. */
  current(): KbTabController | undefined {
    return (this.active ?? [...this.tabs.values()].at(-1))?.controller;
  }

  openCount(): number {
    return this.tabs.size;
  }

  /** For the tests: the controller of the tab for `key`. */
  controllerFor(workspace: AcadusWorkspace, hosted?: HostedKb): KbTabController | undefined {
    return this.tabs.get(tabKey(workspace.root, hosted))?.controller;
  }

  private create(
    workspace: AcadusWorkspace,
    key: string,
    hosted: HostedKb | undefined,
    route: string,
  ): void {
    const { context } = this.shell;
    const root = vscode.Uri.joinPath(context.extensionUri, 'media', 'webview');
    const panel = vscode.window.createWebviewPanel(
      KB_VIEW_TYPE,
      tabTitle(hosted?.name),
      { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [root] },
    );
    const render = (frameOrigin: string | undefined): void => {
      panel.webview.html = kbTabHtml({
        cspSource: panel.webview.cspSource,
        nonce: makeNonce((n) => randomBytes(n)),
        scriptUri: panel.webview
          .asWebviewUri(vscode.Uri.joinPath(root, 'kbtab', 'kbtab.entry.js'))
          .toString(),
        styleUri: panel.webview
          .asWebviewUri(vscode.Uri.joinPath(root, 'kbtab', 'kbtab.entry.css'))
          .toString(),
        title: 'Knowledge Base',
        frameOrigin,
      });
    };
    render(undefined);
    const ports: KbTabPorts = {
      asExternalUri: async (url) =>
        (await vscode.env.asExternalUri(vscode.Uri.parse(url))).toString(),
      openExternal: (url) => vscode.env.openExternal(vscode.Uri.parse(url)),
      theme: () => themeOfKind(vscode.window.activeColorTheme.kind),
      onDidChangeTheme: (listener) => vscode.window.onDidChangeActiveColorTheme(listener),
      setTitle: (title) => {
        panel.title = title;
      },
      setFrameOrigin: render,
      copyToClipboard: (text) => vscode.env.clipboard.writeText(text),
      runCommand: (id, ...args) => vscode.commands.executeCommand(id, ...args),
    };
    const environment: ControllerEnvironment = {
      log: this.shell.log,
      execute: (id, args) => vscode.commands.executeCommand(id, ...args),
    };
    const controller = new KbTabController(panel.webview, environment, {
      workspace,
      hosted,
      route,
      ports,
      onDisposed: () => {
        this.tabs.delete(key);
        if (this.active?.key === key) this.active = undefined;
      },
    }).start();
    const tab: OpenTab = { key, panel, controller };
    this.tabs.set(key, tab);
    this.active = tab;
    panel.onDidChangeViewState((event) => {
      if (event.webviewPanel.active) this.active = tab;
    });
    panel.onDidDispose(() => controller.dispose());
  }

  dispose(): void {
    for (const tab of [...this.tabs.values()]) tab.panel.dispose();
    this.tabs.clear();
  }
}
