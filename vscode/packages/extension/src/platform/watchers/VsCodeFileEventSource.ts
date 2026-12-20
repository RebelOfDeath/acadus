import * as vscode from 'vscode';
import { type Disposable, toDisposable } from '@acadus/core';
import type { FileEventSource } from './ProjectFileListener';

/**
 * File events from the editor's own watcher (`createFileSystemWatcher`), which shares the process of the
 * editor's file watching and honours `files.watcherExclude` for the heavy folders. One recursive watcher per
 * folder; the listener filters further. Paths of created and deleted folders are reported like files, since
 * the `.tex` file list detects structure changes by comparing paths.
 */
export class VsCodeFileEventSource implements FileEventSource {
  watch(root: string, onEvent: (absolutePath: string) => void): Disposable {
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(root), '**/*'),
    );
    const handler = (uri: vscode.Uri) => {
      if (uri.scheme === 'file') onEvent(uri.fsPath);
    };
    // Files and folders that the editor itself created, deleted or renamed. The watcher reports them too, but
    // not for every folder and not before the editor's own operation returns; the batcher joins the repeats.
    const each = (uris: readonly vscode.Uri[]) => {
      for (const uri of uris) handler(uri);
    };
    const subscriptions = [
      watcher.onDidCreate(handler),
      watcher.onDidChange(handler),
      watcher.onDidDelete(handler),
      vscode.workspace.onDidCreateFiles((event) => each(event.files)),
      vscode.workspace.onDidDeleteFiles((event) => each(event.files)),
      vscode.workspace.onDidRenameFiles((event) =>
        each(event.files.flatMap((file) => [file.oldUri, file.newUri])),
      ),
      watcher,
    ];
    return toDisposable(() => {
      for (const subscription of subscriptions) subscription.dispose();
    });
  }
}
