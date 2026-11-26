import * as vscode from 'vscode';
import { type Clock, type Disposable, toDisposable } from '@acadus/core';

/** The part of the `vscode.git` extension API that Acadus uses (API version 1). Optional: Acadus works without it. */
interface GitRepositoryLike {
  readonly rootUri: vscode.Uri;
  readonly state: { readonly onDidChange: vscode.Event<void> };
}
interface GitApiLike {
  readonly repositories: readonly GitRepositoryLike[];
  readonly onDidOpenRepository: vscode.Event<GitRepositoryLike>;
}
interface GitExtensionLike {
  getAPI(version: 1): GitApiLike;
}

/** Debounce for git state changes, which the editor fires many times for one commit or checkout. */
export const GIT_CHANGE_DEBOUNCE_MS = 500;

/**
 * Raises `gitChanged` for the workspace whose folder holds the repository that changed. Uses the built-in
 * `vscode.git` extension when it is present and enabled; otherwise it does nothing and the services fall
 * back to reading git themselves.
 */
export async function watchGit(
  clock: Clock,
  onChanged: (repositoryRoot: string) => void,
): Promise<Disposable> {
  const extension = vscode.extensions.getExtension<GitExtensionLike>('vscode.git');
  if (!extension) return toDisposable(() => undefined);
  let git: GitExtensionLike;
  try {
    git = extension.isActive ? extension.exports : await extension.activate();
  } catch {
    return toDisposable(() => undefined);
  }
  let api: GitApiLike;
  try {
    api = git.getAPI(1);
  } catch {
    // The git extension is installed but disabled.
    return toDisposable(() => undefined);
  }
  const subscriptions: vscode.Disposable[] = [];
  const timers = new Map<string, Disposable>();
  const attach = (repository: GitRepositoryLike) => {
    const root = repository.rootUri.fsPath;
    subscriptions.push(
      repository.state.onDidChange(() => {
        timers.get(root)?.dispose();
        timers.set(
          root,
          clock.setTimer(() => {
            timers.delete(root);
            onChanged(root);
          }, GIT_CHANGE_DEBOUNCE_MS),
        );
      }),
    );
  };
  for (const repository of api.repositories) attach(repository);
  subscriptions.push(api.onDidOpenRepository(attach));
  return toDisposable(() => {
    for (const subscription of subscriptions) subscription.dispose();
    for (const timer of timers.values()) timer.dispose();
    timers.clear();
  });
}
