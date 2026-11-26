import * as vscode from 'vscode';
import { type Disposable, toDisposable } from '@acadus/core';
import type { FileEventSource } from './ProjectFileListener';

/**
 * File events from the editor's own watcher (`createFileSystemWatcher`), which shares the process of the
 * editor's file watching and honours `files.watcherExclude` for the heavy folders. One recursive watcher per
 * folder; the listener filters further.
 */
export class VsCodeFileEventSource implements FileEventSource {
  watch(root: string, onEvent: (absolutePath: string) => void): Disposable {
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(root), '**/*'),
    );
    const handler = (uri: vscode.Uri) => {
      if (uri.scheme === 'file') onEvent(uri.fsPath);
    };
    const subscriptions = [
      watcher.onDidCreate(handler),
      watcher.onDidChange(handler),
      watcher.onDidDelete(handler),
      watcher,
    ];
    return toDisposable(() => {
      for (const subscription of subscriptions) subscription.dispose();
    });
  }
}
