import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  KnowledgeBaseOps,
  ProvenanceGraphServiceKey,
  resolveInProject,
} from '@acadus/core';
import type { AcadusShell } from '../shell/AcadusShell';
import type { LinkTargets } from './openLink';

/** The editor's side of the links in comments of one project. */
export function linkTargets(shell: AcadusShell, workspace: AcadusWorkspace): LinkTargets {
  const openFile = async (relative: string, line: number | null): Promise<boolean> => {
    // Also refuses a symbolic link that leads out of the project.
    const file = await resolveInProject(workspace, relative).catch(() => undefined);
    if (file === undefined) return false;
    if ((await workspace.platform.fs.stat(file))?.type !== 'file') return false;
    const selection = line === null ? undefined : new vscode.Range(line - 1, 0, line - 1, 0);
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(file), {
      preview: false,
      ...(selection ? { selection } : {}),
    });
    return true;
  };
  return {
    file: openFile,
    run: async (id) => (await vscode.commands.executeCommand('acadus.openRunLogs', id)) !== false,
    artifact: async (id) => {
      const graph = workspace.tryGet(ProvenanceGraphServiceKey)?.graph();
      const artifact = graph?.producers.flatMap((p) => p.artifacts).find((a) => a.id === id);
      return artifact === undefined ? false : await openFile(artifact.path, null);
    },
    paper: async (id) => {
      await new KnowledgeBaseOps(workspace).open('paper', id, '');
      return true;
    },
    commit: async (hash) => {
      const result = await workspace.platform.process.run({
        argv: ['git', '--no-optional-locks', 'show', '--stat', '--patch', '--no-color', hash, '--'],
        cwd: workspace.root,
        timeoutMs: 20_000,
        maxCaptureBytes: 1024 * 1024,
      });
      if (result.exitCode !== 0) return false;
      const document = await vscode.workspace.openTextDocument({
        content: result.stdout,
        language: 'diff',
      });
      await vscode.window.showTextDocument(document, { preview: true });
      return true;
    },
    message: (text) => {
      void shell.platform.prompts.notify({ level: 'info', message: text });
    },
  };
}
