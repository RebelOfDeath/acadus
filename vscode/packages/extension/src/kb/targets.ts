import * as vscode from 'vscode';
import type { AcadusWorkspace } from '@acadus/core';
import { targetFolder, targetWorkspace } from '../commands/targets';
import type { AcadusShell } from '../shell/AcadusShell';
import type { CommandTarget } from './arguments';

/**
 * The workspace a command of this workstream acts on. The root named by the caller (a CodeLens or the knowledge
 * base tab knows its folder) wins; then the usual choice of the shell (URI, active editor, the only folder, a
 * pick). With `allowUntracked`, a folder without a manifest counts too: the caller may name it, and a window with no
 * tracked folder offers the folders themselves. The knowledge base commands use it, since a knowledge base needs no
 * Acadus project.
 */
export async function workspaceFor(
  shell: AcadusShell,
  target: CommandTarget,
  argument: unknown,
  options: { allowUntracked?: boolean } = {},
): Promise<AcadusWorkspace | undefined> {
  const tracked = shell.workspaces.list();
  if (target.root !== undefined) {
    const known = options.allowUntracked === true ? shell.workspaces.listAll() : tracked;
    const named = known.find((workspace) => workspace.root === target.root);
    if (named) return named;
  }
  if (options.allowUntracked === true && tracked.length === 0) {
    const folder = await targetFolder(shell, argument, 'Choose the folder of the knowledge base');
    return folder ? await shell.workspaces.ensure(folder) : undefined;
  }
  return await targetWorkspace(shell, target.uri ? vscode.Uri.file(target.uri.fsPath) : argument);
}

/** Save the document at `absolutePath` when it has unsaved edits, so the flow reads what the person sees. */
export async function saveIfDirty(absolutePath: string): Promise<void> {
  const open = vscode.workspace.textDocuments.find(
    (document) => document.uri.scheme === 'file' && document.uri.fsPath === absolutePath,
  );
  if (open?.isDirty) await open.save();
}

/** The file the person is looking at, as an absolute path. */
export function activeFile(): string | undefined {
  const editor = vscode.window.activeTextEditor;
  return editor?.document.uri.scheme === 'file' ? editor.document.uri.fsPath : undefined;
}
