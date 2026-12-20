import * as vscode from 'vscode';
import { type AcadusWorkspace, type Disposable, TexFilesKey, toDisposable } from '@acadus/core';
import { excludePredicate } from './glob';

function readExcludes(folder: vscode.Uri) {
  return [
    vscode.workspace.getConfiguration('files', folder).get<Record<string, unknown>>('exclude'),
    vscode.workspace.getConfiguration('search', folder).get<Record<string, unknown>>('exclude'),
  ] as const;
}

/**
 * Leaves the folders and files that `files.exclude` and `search.exclude` hide out of the walk for `.tex`
 * files (decision: C3's `TexFiles.setExclusion`), now and whenever either setting changes.
 */
export function applyTexExclusions(workspace: AcadusWorkspace): Disposable {
  const texFiles = workspace.tryGet(TexFilesKey);
  if (!texFiles) return toDisposable(() => undefined);
  const folder = vscode.Uri.file(workspace.root);
  const apply = () => {
    const [files, search] = readExcludes(folder);
    texFiles.setExclusion(excludePredicate(files, search));
  };
  apply();
  const subscription = vscode.workspace.onDidChangeConfiguration((event) => {
    if (
      !workspace.isDisposed &&
      (event.affectsConfiguration('files.exclude', folder) ||
        event.affectsConfiguration('search.exclude', folder))
    ) {
      apply();
    }
  });
  return toDisposable(() => {
    subscription.dispose();
  });
}
