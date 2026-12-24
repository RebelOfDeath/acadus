import * as vscode from 'vscode';
import { type AcadusWorkspace, TexFilesKey } from '@acadus/core';
import type { AcadusShell } from '../shell/AcadusShell';

function uriFromArgument(argument: unknown): vscode.Uri | undefined {
  if (argument instanceof vscode.Uri) return argument;
  if (Array.isArray(argument)) return uriFromArgument(argument[0]);
  return undefined;
}

/**
 * The workspace a command acts on (parity item SUP-19). In order: the folder of a URI argument (an explorer
 * click), the folder of the active editor, the only tracked workspace, a quick pick when several are tracked.
 * `undefined` when there is none (a message says so) or the user dismissed the pick.
 *
 * With `allowUntracked`, for commands that need no Acadus project (compile, check citations, Zotero, Overleaf), the
 * folder of the file or the editor counts too, and a window without a tracked folder offers its folders.
 */
export async function targetWorkspace(
  shell: AcadusShell,
  argument?: unknown,
  options: { allowUntracked?: boolean } = {},
): Promise<AcadusWorkspace | undefined> {
  const tracked = shell.workspaces.list();
  const uri = uriFromArgument(argument) ?? vscode.window.activeTextEditor?.document.uri;
  if (uri) {
    const match = shell.workspaces.forUri(uri);
    if (match) return match;
  }
  if (options.allowUntracked === true) {
    const own = uri ? vscode.workspace.getWorkspaceFolder(uri) : undefined;
    const folder =
      own ??
      (tracked.length === 0 ? await targetFolder(shell, argument, 'Choose the folder') : undefined);
    if (folder) {
      const workspace = await shell.workspaces.ensure(folder);
      // Nothing watches the files of a folder without a manifest, so its list of .tex files may be old.
      if (!tracked.includes(workspace)) workspace.tryGet(TexFilesKey)?.invalidate();
      return workspace;
    }
    if (tracked.length === 0) return undefined;
  }
  if (tracked.length === 1) return tracked[0];
  if (tracked.length === 0) {
    await shell.platform.prompts.notify({
      level: 'info',
      message:
        'No Acadus project is open. Open a folder with .acadus/manifest.yaml, or run Acadus: Initialize Research Project.',
    });
    return undefined;
  }
  return await shell.platform.prompts.pick(
    tracked.map((workspace) => ({
      value: workspace,
      label: workspace.name,
      description: workspace.root,
    })),
    { title: 'Choose an Acadus project' },
  );
}

/**
 * The workspace folder for commands that run before a manifest exists (Initialize Research Project): with no
 * folder open it offers to open one, with several it asks which.
 */
export async function targetFolder(
  shell: AcadusShell,
  argument?: unknown,
  title = 'Choose the folder to initialize',
): Promise<vscode.WorkspaceFolder | undefined> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length === 0) {
    const answer = await shell.platform.prompts.notify({
      level: 'info',
      message: 'Open a folder first.',
      actions: [{ id: 'open', label: 'Open Folder' }],
    });
    if (answer === 'open')
      await vscode.commands.executeCommand('workbench.action.files.openFolder');
    return undefined;
  }
  const uri = uriFromArgument(argument) ?? vscode.window.activeTextEditor?.document.uri;
  const fromUri = uri ? vscode.workspace.getWorkspaceFolder(uri) : undefined;
  if (fromUri) return fromUri;
  if (folders.length === 1) return folders[0];
  return await shell.platform.prompts.pick(
    folders.map((folder) => ({
      value: folder,
      label: folder.name,
      description: folder.uri.fsPath,
    })),
    { title },
  );
}
