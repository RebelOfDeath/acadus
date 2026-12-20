import * as vscode from 'vscode';
import type { EditorHost, EditorRangeEdit, OpenDocument } from './EditorDocuments';

function findDocument(path: string): vscode.TextDocument | undefined {
  const target = vscode.Uri.file(path).toString();
  return vscode.workspace.textDocuments.find(
    (doc) => doc.uri.scheme === 'file' && doc.uri.toString() === target && !doc.isClosed,
  );
}

/** {@link EditorHost} over the open text documents of the window. */
export class VsCodeEditorHost implements EditorHost {
  find(path: string): OpenDocument | undefined {
    const doc = findDocument(path);
    if (!doc) return undefined;
    return {
      text: doc.getText(),
      eol: doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n',
      isDirty: doc.isDirty,
    };
  }

  async applyRanges(path: string, edits: readonly EditorRangeEdit[]): Promise<boolean> {
    const doc = findDocument(path);
    if (!doc) return false;
    // One WorkspaceEdit on one document is one undo step.
    const workspaceEdit = new vscode.WorkspaceEdit();
    for (const edit of edits) {
      workspaceEdit.replace(
        doc.uri,
        new vscode.Range(edit.start.line, edit.start.character, edit.end.line, edit.end.character),
        edit.newText,
      );
    }
    return await vscode.workspace.applyEdit(workspaceEdit);
  }

  async save(path: string): Promise<boolean> {
    const doc = findDocument(path);
    return doc ? await doc.save() : false;
  }
}
