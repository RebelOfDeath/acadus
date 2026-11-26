import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { makeNonce, pageHtml } from './html';
import type { ViewController } from './ViewController';

export interface WebviewViewSpec {
  /** The view id declared in package.json, for example `acadus.runs`. */
  readonly id: string;
  /** The window title, for the page. */
  readonly title: string;
  /** The bundle of the page under `media/webview/`, without extension: `views/runs.entry`. */
  readonly entry: string;
}

/**
 * Hosts a page of the webview app in a webview view. The editor discards the page of a hidden view
 * (`retainContextWhenHidden` stays off, as decision L18 does for the PDF viewer), and each page keeps its own UI
 * state through `setState`, so a hidden view costs no memory.
 */
export class AcadusWebviewViewProvider implements vscode.WebviewViewProvider {
  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly spec: WebviewViewSpec,
    private readonly createController: (webview: vscode.Webview) => ViewController<never>,
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    const root = vscode.Uri.joinPath(this.context.extensionUri, 'media', 'webview');
    view.webview.options = { enableScripts: true, localResourceRoots: [root] };
    view.webview.html = pageHtml({
      cspSource: view.webview.cspSource,
      nonce: makeNonce((n) => randomBytes(n)),
      scriptUri: view.webview
        .asWebviewUri(vscode.Uri.joinPath(root, `${this.spec.entry}.js`))
        .toString(),
      styleUri: view.webview
        .asWebviewUri(vscode.Uri.joinPath(root, `${this.spec.entry}.css`))
        .toString(),
      title: this.spec.title,
    });
    const controller = this.createController(view.webview);
    controller.setVisible(view.visible);
    view.onDidChangeVisibility(() => controller.setVisible(view.visible));
    view.onDidDispose(() => controller.dispose());
  }
}
