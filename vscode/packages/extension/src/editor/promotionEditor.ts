import * as vscode from 'vscode';
import type { PromotionEditor } from '@acadus/core';
import { isTexDocument } from './env';

/**
 * The `.tex` editor an experiment promotion inserts into (IDX-15): the active editor when it holds a `.tex`
 * file, else none, so the macro goes to the clipboard. `insertAtCaret` is one undoable edit named by the
 * editor's undo stack, moves the caret behind the macro, and saves the document. Kotlin:
 * `ExperimentPromotion.currentTexEditor` and `insertAtCaret`.
 */
export function activeTexPromotionEditor(): PromotionEditor | null {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !isTexDocument(editor.document)) return null;
  return {
    async insertAtCaret(text: string): Promise<boolean> {
      const { document } = editor;
      if (document.isClosed) return false;
      const start = editor.selection.active;
      const applied = await editor.edit((builder) => builder.insert(start, text), {
        undoStopBefore: true,
        undoStopAfter: true,
      });
      if (!applied) return false;
      // The caret lands behind the inserted text, whatever line endings the text had.
      const end = document.positionAt(
        document.offsetAt(start) +
          text.replaceAll('\n', document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n').length,
      );
      editor.selection = new vscode.Selection(end, end);
      return await document.save();
    },
  };
}
