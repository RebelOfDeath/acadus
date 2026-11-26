import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { ReviewRequest, ReviewResult } from '@acadus/core';
import type { ReviewLayout } from '@acadus/webview-ui/review';
import { makeNonce, pageHtml } from '../views/html';
import { panelEnvironment, type PanelLog } from './panelEnvironment';
import { ReviewController } from './ReviewController';

export const REVIEW_VIEW_TYPE = 'acadus.review';

export interface ReviewPanelOptions {
  extensionUri: vscode.Uri;
  readOnly: boolean;
  layout: ReviewLayout;
  onLayout?: (layout: ReviewLayout) => void;
  viewColumn?: vscode.ViewColumn;
  log?: PanelLog;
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

    const webview = this.panel.webview;
    this.controller = new ReviewController(
      webview,
      panelEnvironment(vscode.commands, options.log),
      request,
      {
        readOnly: options.readOnly,
        layout: options.layout,
        ...(options.onLayout ? { onLayout: options.onLayout } : {}),
        onFinish: (result) => {
          settle(result);
          this.dispose();
        },
      },
    ).start();

    webview.html = pageHtml({
      cspSource: webview.cspSource,
      nonce: makeNonce((n) => randomBytes(n)),
      scriptUri: webview
        .asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'review/review.entry.js'))
        .toString(),
      styleUri: webview
        .asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'review/review.entry.css'))
        .toString(),
      title: request.title,
    });
    this.disposables.push(
      // Closing the tab is a discard, as closing the plugin's dialog is.
      this.panel.onDidDispose(() => {
        this.disposed = true;
        this.controller.discard();
        this.controller.dispose();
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
