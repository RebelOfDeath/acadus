import * as vscode from 'vscode';
import type { AcadusShell } from '../shell/AcadusShell';
import { isTexDocument } from './env';
import { firstBindingOnLine, lineHasIncludegraphics } from './scan';

/**
 * Sets `acadus.caretOnBinding` and `acadus.caretOnIncludegraphics` from the caret line of the active `.tex`
 * editor (parity items ACT-05, ACT-08). The check is one regular expression over one line, so it is cheap on
 * each selection change; an unchanged value costs nothing in `ContextKeys`.
 */
export function trackCaretContext(shell: AcadusShell): vscode.Disposable {
  const update = (): void => {
    const editor = vscode.window.activeTextEditor;
    let onBinding = false;
    let onGraphics = false;
    if (editor && isTexDocument(editor.document)) {
      const text = editor.document.lineAt(editor.selection.active.line).text;
      onBinding = firstBindingOnLine(text) !== undefined;
      onGraphics = lineHasIncludegraphics(text);
    }
    void shell.contextKeys.set('acadus.caretOnBinding', onBinding);
    void shell.contextKeys.set('acadus.caretOnIncludegraphics', onGraphics);
  };
  update();
  return vscode.Disposable.from(
    vscode.window.onDidChangeTextEditorSelection(update),
    vscode.window.onDidChangeActiveTextEditor(update),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document === vscode.window.activeTextEditor?.document) update();
    }),
  );
}
