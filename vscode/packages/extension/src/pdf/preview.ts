import path from 'node:path';
import * as vscode from 'vscode';
import type { ViewState } from '@acadus/webview-ui/src/pdf/protocol';
import type { PdfContext } from './context';
import { pdfPathFor } from './PdfBackend';
import { ViewerSession } from './ViewerSession';

export const PREVIEW_VIEW_TYPE = 'acadus.pdfPreview';

export const NO_ROOT_TEXT =
  'No root document found. Add a % !TEX root comment or a \\documentclass.';

export const isTex = (d: vscode.TextDocument): boolean =>
  d.languageId === 'latex' || d.languageId === 'tex' || d.fileName.endsWith('.tex');

/** The root document and the PDF of a `.tex` editor, or undefined. */
export async function resolvePdf(
  ctx: PdfContext,
  editor: vscode.TextEditor,
): Promise<{ root: string; pdf: string } | undefined> {
  const backend = ctx.backends.forPath(editor.document.uri.fsPath);
  const root = await backend.findRoot(editor.document.uri.fsPath, editor.document.getText());
  return root === undefined ? undefined : { root, pdf: pdfPathFor(root) };
}

/**
 * Opens the PDF preview beside a `.tex` editor (MAN-53). One preview serves a PDF: with two `.tex` files of one
 * manuscript open, a second command reveals the first preview, so both always show the same PDF at the same place.
 */
export async function openPreview(
  ctx: PdfContext,
  texEditor?: vscode.TextEditor,
  preserveFocus = true,
): Promise<ViewerSession | undefined> {
  const editor = texEditor ?? vscode.window.activeTextEditor;
  if (!editor || !isTex(editor.document)) {
    void vscode.window.showInformationMessage('Open a .tex file first.');
    return undefined;
  }
  const target = await resolvePdf(ctx, editor);
  if (!target) {
    void vscode.window.showWarningMessage(NO_ROOT_TEXT);
    return undefined;
  }
  const existing = (await ctx.sessionsFor(target.pdf)).find((s) => s.kind === 'preview');
  if (existing) {
    existing.panel.reveal(existing.panel.viewColumn, preserveFocus);
    return existing;
  }
  const panel = vscode.window.createWebviewPanel(
    PREVIEW_VIEW_TYPE,
    'PDF Preview',
    { viewColumn: vscode.ViewColumn.Beside, preserveFocus },
    { enableScripts: true, retainContextWhenHidden: false },
  );
  panel.title = 'PDF Preview';
  return new ViewerSession(ctx, panel, target.pdf, 'preview');
}

/** Restores a preview after a restart from the state the viewer saved with `setState`. */
export function previewSerializer(ctx: PdfContext): vscode.WebviewPanelSerializer {
  return {
    deserializeWebviewPanel(panel: vscode.WebviewPanel, state: unknown): Promise<void> {
      const s = state as (Partial<ViewState> & { pdf?: unknown }) | undefined;
      if (typeof s?.pdf === 'string' && s.pdf.length > 0 && path.isAbsolute(s.pdf)) {
        panel.title = 'PDF Preview';
        new ViewerSession(ctx, panel, s.pdf, 'preview');
      } else {
        panel.dispose();
      }
      return Promise.resolve();
    },
  };
}
