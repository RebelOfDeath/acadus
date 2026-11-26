import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { FormInit } from '@acadus/webview-ui/forms';
import { panelEnvironment, type PanelLog } from '../review/panelEnvironment';
import { makeNonce, pageHtml } from '../views/html';
import { FormController, type FormHandlers } from './FormController';

export const FORM_VIEW_TYPE = 'acadus.form';

export interface FormPanelOptions {
  extensionUri: vscode.Uri;
  handlers?: FormHandlers;
  viewColumn?: vscode.ViewColumn;
  log?: PanelLog;
}

/** One open form: a webview panel that resolves `result` with the submitted values, or `undefined` when cancelled. */
export class FormPanel implements vscode.Disposable {
  readonly controller: FormController;
  readonly result: Promise<unknown>;
  private readonly panel: vscode.WebviewPanel;
  private readonly disposables: vscode.Disposable[] = [];
  private disposed = false;

  constructor(init: FormInit, options: FormPanelOptions) {
    const mediaRoot = vscode.Uri.joinPath(options.extensionUri, 'media', 'webview');
    this.panel = vscode.window.createWebviewPanel(
      FORM_VIEW_TYPE,
      `Acadus: ${init.title}`,
      { viewColumn: options.viewColumn ?? vscode.ViewColumn.Active, preserveFocus: false },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [mediaRoot] },
    );
    let settle: (values: unknown) => void = () => {};
    this.result = new Promise((resolve) => {
      settle = resolve;
    });
    const webview = this.panel.webview;
    this.controller = new FormController(
      webview,
      panelEnvironment(vscode.commands, options.log),
      init,
      {
        ...(options.handlers ? { handlers: options.handlers } : {}),
        onFinish: (values) => {
          settle(values);
          this.dispose();
        },
      },
    ).start();
    webview.html = pageHtml({
      cspSource: webview.cspSource,
      nonce: makeNonce((n) => randomBytes(n)),
      scriptUri: webview
        .asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'forms/forms.entry.js'))
        .toString(),
      styleUri: webview
        .asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'forms/forms.entry.css'))
        .toString(),
      title: init.title,
    });
    this.disposables.push(
      this.panel.onDidChangeViewState((event) => {
        if (event.webviewPanel.visible) this.controller.refreshView();
      }),
      this.panel.onDidDispose(() => {
        this.disposed = true;
        this.controller.cancel();
        this.controller.dispose();
        settle(undefined);
        for (const d of this.disposables) d.dispose();
      }),
    );
  }

  reveal(): void {
    if (!this.disposed) this.panel.reveal(undefined, false);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.panel.dispose();
  }
}
