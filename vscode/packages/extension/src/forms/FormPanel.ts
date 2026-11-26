import * as vscode from 'vscode';
import type { FormWebviewMessage } from '@acadus/webview-ui/src/forms/protocol';
import type { FormInit } from '@acadus/webview-ui/src/forms/types';
import { createNonce, renderWebviewHtml } from '../review/webviewHtml';
import { FormController, type FormHandlers } from './FormController';

export const FORM_VIEW_TYPE = 'acadus.form';

export interface FormPanelOptions {
  extensionUri: vscode.Uri;
  handlers?: FormHandlers;
  viewColumn?: vscode.ViewColumn;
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
    this.controller = new FormController(init, {
      ...(options.handlers ? { handlers: options.handlers } : {}),
      post: (message) => {
        if (!this.disposed) void this.panel.webview.postMessage(message);
      },
      onFinish: (values) => {
        settle(values);
        this.dispose();
      },
    });
    const webview = this.panel.webview;
    webview.html = renderWebviewHtml({
      title: init.title,
      cspSource: webview.cspSource,
      nonce: createNonce(),
      scriptUri: webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'forms.js')).toString(),
      styleUri: webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'forms.css')).toString(),
    });
    this.disposables.push(
      webview.onDidReceiveMessage((message: FormWebviewMessage) => this.controller.handle(message)),
      this.panel.onDidChangeViewState((event) => {
        if (event.webviewPanel.visible) this.controller.refresh();
      }),
      this.panel.onDidDispose(() => {
        this.disposed = true;
        this.controller.cancel();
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
