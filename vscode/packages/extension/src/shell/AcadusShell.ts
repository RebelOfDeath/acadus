import type * as vscode from 'vscode';
import type { AcadusWorkspace, WorkspaceResolver } from '@acadus/core';
import type { CommandRegistry } from '../commands/CommandRegistry';
import type { Notifications } from '../notifications';
import type { ProblemDiagnostics } from '../problems/ProblemDiagnostics';
import type { SharedPlatform } from '../platform/createPlatform';
import type { FreshnessDocuments } from '../staleness/FreshnessDocuments';
import type { ContextKeys } from '../workspaces/ContextKeys';
import type { WorkspaceManager } from '../workspaces/WorkspaceManager';

/**
 * What the shell offers to the code that plugs into it: command handlers, feature activators of the other
 * workstreams, and the services of the folders. Everything here is created before the first feature
 * activates, so a feature never sees a half-built shell.
 */
export interface AcadusShell {
  readonly context: vscode.ExtensionContext;
  /** The `Acadus` log channel. */
  readonly log: vscode.LogOutputChannel;
  /** The platform seams that all folders share (prompts, secrets, resources, the MCP endpoint publisher). */
  readonly platform: SharedPlatform;
  readonly workspaces: WorkspaceManager;
  /** Choice among the workspaces for tools that take a `projectPath` (parity item AGT-22). */
  readonly resolver: WorkspaceResolver;
  readonly commands: CommandRegistry<AcadusShell>;
  readonly contextKeys: ContextKeys;
  /** The notifications of the cross-cutting checklist (run failures, hints, degraded rewrites) with their actions. */
  readonly notifications: Notifications;
  /** The graph and manifest problems in the Problems panel. */
  readonly problemDiagnostics: ProblemDiagnostics;
  /** Read-only documents that show Explain Freshness reports. */
  readonly freshnessDocuments: FreshnessDocuments;
  /**
   * Claim a view id declared in `package.json`. A claimed view gets no placeholder from the shell, so the
   * claiming workstream registers its own provider (`registerTreeDataProvider` or
   * `registerWebviewViewProvider`) for it.
   */
  claimView(viewId: string): vscode.Disposable;
}

/** A feature of another workstream, activated once the shell is up. Return what to dispose on deactivation. */
export type FeatureActivator = (shell: AcadusShell) => vscode.Disposable | void;

export type { AcadusWorkspace };
