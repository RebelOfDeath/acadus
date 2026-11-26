import * as vscode from 'vscode';
import type { AcadusWorkspace } from '@acadus/core';
import { positionFromOffset, type OpenTarget } from './model/navigation';

/**
 * Open a project file. With an `offset` (a manuscript binding) the file opens as text with the caret there, the
 * offset converted for CRLF files (decision L10); without one, the editor's own opener picks the editor, so figures
 * and PDFs open in their viewers. Resolves to `false` when the file does not exist.
 */
export async function openProjectFile(
  workspace: Pick<AcadusWorkspace, 'resolve'>,
  target: OpenTarget,
  options: { preview?: boolean } = {},
): Promise<boolean> {
  const uri = vscode.Uri.file(workspace.resolve(target.path));
  try {
    await vscode.workspace.fs.stat(uri);
  } catch {
    return false;
  }
  if (target.offset === undefined) {
    await vscode.commands.executeCommand('vscode.open', uri, { preview: options.preview ?? true });
    return true;
  }
  const document = await vscode.workspace.openTextDocument(uri);
  const position = positionFromOffset(document.getText(), target.offset);
  const at = new vscode.Position(position.line, position.character);
  await vscode.window.showTextDocument(document, {
    selection: new vscode.Range(at, at),
    preview: options.preview ?? true,
  });
  return true;
}
