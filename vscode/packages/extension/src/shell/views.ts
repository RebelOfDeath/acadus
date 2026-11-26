import * as vscode from 'vscode';
import { VIEWS } from '../contributes/views';

/** Plain-text page for a webview view that no workstream has claimed yet. Uses only the editor's own styles. */
function placeholderHtml(name: string): string {
  return `<!doctype html><html lang="en"><body><p>The ${name} view is not available in this build yet.</p></body></html>`;
}

/**
 * Registers a minimal provider for each declared view that no workstream claimed, so a view never shows the
 * editor's "no data provider registered" error. Tree views get an empty tree (which shows their welcome
 * content); webview views get a one-line page.
 */
export function registerPlaceholderViews(claimed: ReadonlySet<string>): vscode.Disposable[] {
  const disposables: vscode.Disposable[] = [];
  for (const view of VIEWS) {
    if (claimed.has(view.id)) continue;
    if (view.type === 'webview') {
      disposables.push(
        vscode.window.registerWebviewViewProvider(view.id, {
          resolveWebviewView(webviewView) {
            webviewView.webview.html = placeholderHtml(view.name);
          },
        }),
      );
    } else {
      disposables.push(
        vscode.window.registerTreeDataProvider<never>(view.id, {
          getChildren: () => [],
          getTreeItem: (element) => element,
        }),
      );
    }
  }
  return disposables;
}
