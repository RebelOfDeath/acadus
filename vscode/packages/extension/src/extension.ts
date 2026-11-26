import * as vscode from 'vscode';
import { MANIFEST_PATH } from '@acadus/core';
import { CommandRegistry } from './commands/CommandRegistry';
import { HANDLER_SOURCES } from './commands/handlers';
import { COMMANDS, commandTitle } from './contributes/commands';
import { createSharedPlatform } from './platform/createPlatform';
import type { AcadusShell } from './shell/AcadusShell';
import { FEATURE_ACTIVATORS } from './shell/features';
import { CORE_REGISTRATIONS } from './shell/registrations';
import { registerPlaceholderViews } from './shell/views';
import { StatusBar } from './status/StatusBar';
import { ContextKeys } from './workspaces/ContextKeys';
import { WorkspaceManager } from './workspaces/WorkspaceManager';

/** What other code (and the integration tests) can read from the extension. */
export interface AcadusApi {
  /** Version from package.json. */
  readonly version: string;
  /** How long `activate` took, in milliseconds. */
  readonly activationMs: number;
  /** Time from the start of the extension host to the end of `activate`, in milliseconds. */
  readonly hostUptimeMs: number;
  /** The shell, for the integration tests and for the workstreams' own tests. Not a public API. */
  readonly shell: AcadusShell;
  /** The status bar item's current content. */
  statusBar(): { text: string; tooltip: string; visible: boolean };
}

/** The activation budget of the tiny fixture project, in milliseconds (checked by the integration test). */
export const ACTIVATION_BUDGET_MS = 50;

export async function activate(context: vscode.ExtensionContext): Promise<AcadusApi> {
  const started = performance.now();
  const version = String((context.extension.packageJSON as { version: string }).version);

  const { platform, subscriptions } = createSharedPlatform(context);
  context.subscriptions.push(...subscriptions);
  const keys = new ContextKeys();
  const workspaces = new WorkspaceManager(platform, context, CORE_REGISTRATIONS, keys);
  context.subscriptions.push(workspaces);

  const claimed = new Set<string>();
  const commands = new CommandRegistry<AcadusShell>(
    () => shell,
    commandTitle,
    (message) => void vscode.window.showInformationMessage(message),
  );
  const shell: AcadusShell = {
    context,
    log: platform.log,
    platform,
    workspaces,
    resolver: workspaces.resolver,
    commands,
    contextKeys: keys,
    claimView(viewId) {
      claimed.add(viewId);
      return new vscode.Disposable(() => claimed.delete(viewId));
    },
  };

  for (const source of HANDLER_SOURCES) commands.add(source);
  for (const spec of COMMANDS) {
    context.subscriptions.push(
      vscode.commands.registerCommand(spec.id, (...args: unknown[]) =>
        commands.run(spec.id, args).catch((error: unknown) => {
          const text = error instanceof Error ? error.message : String(error);
          platform.log.error(`${spec.id} failed: ${text}`);
          void vscode.window.showErrorMessage(`${commandTitle(spec.id)} failed: ${text}`);
          return undefined;
        }),
      ),
    );
  }

  // The folder scan is the only awaited work: one stat per folder. Everything else is lazy.
  await workspaces.start();

  for (const activator of FEATURE_ACTIVATORS) {
    const disposable = activator(shell);
    if (disposable) context.subscriptions.push(disposable);
  }
  context.subscriptions.push(...registerPlaceholderViews(claimed));
  const statusBar = new StatusBar(workspaces);
  context.subscriptions.push(statusBar);

  const activationMs = Math.round((performance.now() - started) * 100) / 100;
  const hostUptimeMs = Math.round(process.uptime() * 1000);
  const tracked = workspaces.list().length;
  platform.log.info(
    `Acadus ${version} activated in ${activationMs} ms, ${hostUptimeMs} ms after the extension host started. ` +
      `${tracked} folder${tracked === 1 ? '' : 's'} with ${MANIFEST_PATH}.`,
  );
  return {
    version,
    activationMs,
    hostUptimeMs,
    shell,
    statusBar: () => statusBar.current(),
  };
}

export function deactivate(): void {
  // Everything registered in activate is disposed through context.subscriptions.
}
