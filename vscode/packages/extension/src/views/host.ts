import type * as vscode from 'vscode';
import type { AcadusWorkspace, Resources } from '@acadus/core';
import type { ViewPorts } from './ports';

/** The workspaces of the window that have Acadus. E1's `WorkspaceManager` has this shape. */
export interface WorkspaceSource {
  /** The workspaces of folders with a manifest. */
  list(): readonly AcadusWorkspace[];
  /** The tracked workspace for a URI inside one. */
  forUri(uri: vscode.Uri): AcadusWorkspace | undefined;
  /** The workspace of the folder in front, also when it has no manifest. */
  active?(): Promise<AcadusWorkspace | undefined>;
  /** Fires when a workspace is added or removed. */
  readonly onDidChange: vscode.Event<unknown>;
}

export interface ViewsLog {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

/**
 * What `registerViews` needs from the shell. Small on purpose: the views depend on these few functions and not
 * on the shell's classes, so they run in tests and in the harness extension with a plain object, and E1 adapts its
 * shell with `activateViews` (see `index.ts`).
 */
export interface ViewsHost {
  readonly context: vscode.ExtensionContext;
  readonly log: ViewsLog;
  readonly workspaces: WorkspaceSource;
  /** The bundled files. */
  readonly resources: Resources;
  /** Claim a view id so the shell registers no placeholder for it. */
  claimView(viewId: string): vscode.Disposable;
  /** Register the handler of a contributed command. */
  registerCommand(id: string, handler: (...args: unknown[]) => unknown): vscode.Disposable;
  /** Set a context key for `when` clauses. */
  setContext(key: string, value: unknown): PromiseLike<unknown>;
  /**
   * The ports of a workspace that core areas provide (graph and staleness come from the workspace's services).
   * Return only what is available; the views use "not available" defaults for the rest.
   */
  ports?(workspace: AcadusWorkspace): Partial<ViewPorts>;
}
