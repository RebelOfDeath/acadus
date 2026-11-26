import * as vscode from 'vscode';
import type { ReviewRequest, ReviewResult } from '@acadus/core';
import type { ReviewLayout, ReviewWebviewMessage } from '@acadus/webview-ui/src/review/protocol';
import { ReviewController } from './ReviewController';
import { createNonce, renderWebviewHtml } from './webviewHtml';

export const REVIEW_VIEW_TYPE = 'acadus.review';

export interface ReviewPanelOptions {
  extensionUri: vscode.Uri;
  readOnly: boolean;
  layout: ReviewLayout;
  onLayout?: (layout: ReviewLayout) => void;
  viewColumn?: vscode.ViewColumn;
}

/** One open review editor: a webview panel and the controller behind it. */
export class ReviewPanel implements vscode.Disposable {
  readonly controller: ReviewController;
  readonly result: Promise<ReviewResult | undefined>;
  private readonly panel: vscode.WebviewPanel;
  private readonly disposables: vscode.Disposable[] = [];
  private disposed = false;

  constructor(request: ReviewRequest, options: ReviewPanelOptions) {
    const mediaRoot = vscode.Uri.joinPath(options.extensionUri, 'media', 'webview');
    this.panel = vscode.window.createWebviewPanel(
      REVIEW_VIEW_TYPE,
      request.title,
      { viewColumn: options.viewColumn ?? vscode.ViewColumn.Active, preserveFocus: false },
      {
        enableScripts: true,
        // A review is short-lived, and losing the scroll position and the choices when the tab is hidden
        // would cost the user work.
        retainContextWhenHidden: true,
        localResourceRoots: [mediaRoot],
      },
    );

    let settle: (result: ReviewResult | undefined) => void = () => {};
    this.result = new Promise((resolve) => {
      settle = resolve;
    });

    this.controller = new ReviewController(request, {
      readOnly: options.readOnly,
      layout: options.layout,
      ...(options.onLayout ? { onLayout: options.onLayout } : {}),
      post: (message) => {
        if (!this.disposed) void this.panel.webview.postMessage(message);
      },
      onFinish: (result) => {
        settle(result);
        this.dispose();
      },
    });

    const webview = this.panel.webview;
    webview.html = renderWebviewHtml({
      title: request.title,
      cspSource: webview.cspSource,
      nonce: createNonce(),
      scriptUri: webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'review.js')).toString(),
      styleUri: webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'review.css')).toString(),
    });
    this.disposables.push(
      webview.onDidReceiveMessage((message: ReviewWebviewMessage) =>
        this.controller.handle(message),
      ),
      // Closing the tab is a discard, as closing the plugin's dialog is.
      this.panel.onDidDispose(() => {
        this.disposed = true;
        this.controller.discard();
        settle(undefined);
        for (const d of this.disposables) d.dispose();
      }),
    );
  }

  get active(): boolean {
    return !this.disposed && this.panel.active;
  }

  onDidChangeViewState(listener: () => void): vscode.Disposable {
    return this.panel.onDidChangeViewState(listener);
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
