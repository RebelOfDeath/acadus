import * as vscode from 'vscode';

/** Scheme of the read-only documents that show the Explain Freshness report. */
export const FRESHNESS_SCHEME = 'acadus-freshness';

/**
 * Serves the Explain Freshness reports as read-only Markdown documents. A virtual document with a content
 * provider cannot be edited, which is what a report needs until the form of workstream E5 replaces it.
 */
export class FreshnessDocuments implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly texts = new Map<string, string>();
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.changed.event;

  /** Set the text for `name` and return the document's address. Showing the same name again updates it. */
  set(name: string, text: string): vscode.Uri {
    const uri = vscode.Uri.from({ scheme: FRESHNESS_SCHEME, path: `/${name}` });
    this.texts.set(uri.toString(), text);
    this.changed.fire(uri);
    return uri;
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.texts.get(uri.toString()) ?? '';
  }

  dispose(): void {
    this.texts.clear();
    this.changed.dispose();
  }
}
