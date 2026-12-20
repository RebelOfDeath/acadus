import { realpath } from 'node:fs/promises';
import * as vscode from 'vscode';
import type { SourceLocation } from './PdfBackend';

let flashDecoration: vscode.TextEditorDecorationType | undefined;

/** Created on first use, so nothing is allocated at activation. */
function decoration(): vscode.TextEditorDecorationType {
  flashDecoration ??= vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    backgroundColor: new vscode.ThemeColor('editor.findMatchHighlightBackground'),
    overviewRulerColor: new vscode.ThemeColor('editor.findMatchHighlightBackground'),
    overviewRulerLane: vscode.OverviewRulerLane.Center,
  });
  return flashDecoration;
}

/** A highlight of the line a click landed on for one second, as the plugin does (MAN-64). */
export function flashLine(editor: vscode.TextEditor, line: number): void {
  const range = new vscode.Range(line, 0, line, 0);
  const type = decoration();
  editor.setDecorations(type, [range]);
  setTimeout(() => editor.setDecorations(type, []), 1000);
}

/**
 * synctex prints real paths (on macOS /tmp is /private/tmp, and symlinked folders resolve), while the editor
 * may hold the same file under the path the user opened. Reuse the open document instead of opening a second
 * tab for the same file.
 */
export async function matchOpenDocument(file: string): Promise<vscode.Uri> {
  let real: string;
  try {
    real = await realpath(file);
  } catch {
    return vscode.Uri.file(file);
  }
  for (const d of vscode.workspace.textDocuments) {
    if (d.uri.scheme !== 'file') continue;
    try {
      if ((await realpath(d.uri.fsPath)) === real) return d.uri;
    } catch {
      /* a deleted file */
    }
  }
  return vscode.Uri.file(file);
}

/** Opens a source location in the editor: the file at that line, in the column where it already shows if it does. */
export async function openSource(
  loc: SourceLocation,
  viewerColumn: vscode.ViewColumn | undefined,
): Promise<vscode.TextEditor> {
  const uri = await matchOpenDocument(loc.filePath);
  const existing = vscode.window.visibleTextEditors.find(
    (e) => e.document.uri.toString() === uri.toString(),
  );
  const other = vscode.window.visibleTextEditors.find(
    (e) => e.viewColumn !== undefined && e.viewColumn !== viewerColumn,
  );
  const pos = new vscode.Position(Math.max(0, loc.line - 1), Math.max(0, loc.column - 1));
  const editor = await vscode.window.showTextDocument(uri, {
    viewColumn:
      existing?.viewColumn ??
      other?.viewColumn ??
      vscode.window.activeTextEditor?.viewColumn ??
      vscode.ViewColumn.One,
    selection: new vscode.Range(pos, pos),
    preserveFocus: false,
  });
  editor.revealRange(
    new vscode.Range(pos, pos),
    vscode.TextEditorRevealType.InCenterIfOutsideViewport,
  );
  flashLine(editor, pos.line);
  return editor;
}
