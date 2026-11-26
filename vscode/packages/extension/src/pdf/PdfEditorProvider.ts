import type * as vscode from 'vscode';
import type { PdfContext } from './context';
import { ViewerSession } from './ViewerSession';

/** The view type of the `.pdf` custom editor (priority `option`, decision L18). */
export const EDITOR_VIEW_TYPE = 'acadus.pdfViewer';

class PdfDocument implements vscode.CustomDocument {
  constructor(readonly uri: vscode.Uri) {}
  dispose(): void {}
}

/** A read-only custom editor for `*.pdf`: the standalone PDF viewer (MAN-60), live reload included. */
export class PdfEditorProvider implements vscode.CustomReadonlyEditorProvider<PdfDocument> {
  constructor(private readonly ctx: PdfContext) {}

  openCustomDocument(uri: vscode.Uri): PdfDocument {
    return new PdfDocument(uri);
  }

  resolveCustomEditor(document: PdfDocument, panel: vscode.WebviewPanel): void {
    new ViewerSession(this.ctx, panel, document.uri.fsPath, 'editor');
  }
}
