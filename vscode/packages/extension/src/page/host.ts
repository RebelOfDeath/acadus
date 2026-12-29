import * as vscode from 'vscode';
import type { AcadusWorkspace } from '@acadus/core';
import type { AcadusShell } from '../shell/AcadusShell';
import { describeError } from './session';

/** The workspace of a file, also in a folder without a manifest. */
export async function workspaceOf(shell: AcadusShell, uri: vscode.Uri): Promise<AcadusWorkspace> {
  const tracked = shell.workspaces.forUri(uri);
  if (tracked) return tracked;
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (uri.scheme !== 'file' || !folder)
    throw new Error('Save the file in a folder of this window first.');
  return await shell.workspaces.ensure(folder);
}

/** Registers a command that waits for the folders of the window and shows its error. */
export function registerCommand(
  shell: AcadusShell,
  command: string,
  handler: (...args: unknown[]) => unknown,
): vscode.Disposable {
  return vscode.commands.registerCommand(command, async (...args: unknown[]) => {
    try {
      await shell.workspaces.ready;
      return await handler(...args);
    } catch (error) {
      const message = describeError(error);
      shell.log.error(`${command} failed: ${message}`);
      void vscode.window.showErrorMessage(message);
      return undefined;
    }
  });
}

/** Opens the editors of a kind again after a window reload. `create` gets the file and what the panel kept. */
export function restorePanels(
  shell: AcadusShell,
  viewType: string,
  create: (
    panel: vscode.WebviewPanel,
    document: vscode.TextDocument,
    state: Readonly<Record<string, unknown>>,
  ) => Promise<unknown>,
): vscode.Disposable {
  return vscode.window.registerWebviewPanelSerializer(viewType, {
    deserializeWebviewPanel: async (panel, state) => {
      try {
        const saved = (state ?? {}) as Record<string, unknown>;
        if (typeof saved['uri'] !== 'string') throw new Error('Nothing to restore.');
        const document = await vscode.workspace.openTextDocument(vscode.Uri.parse(saved['uri']));
        await shell.workspaces.ready;
        await create(panel, document, saved);
      } catch (error) {
        shell.log.info(`An editor was not restored: ${String(error)}`);
        panel.dispose();
      }
    },
  });
}
