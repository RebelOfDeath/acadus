import * as vscode from 'vscode';
import { disposeSharedKbWebServers, MANIFEST_PATH } from '@acadus/core';
import { CommandRegistry } from './commands/CommandRegistry';
import { HANDLER_SOURCES } from './commands/handlers';
import { COMMANDS, commandTitle } from './contributes/commands';
import { compileHub } from './latex/CompileHub';
import { CompileReporter } from './latex/CompileReporter';
import { Notifications } from './notifications';
import { ProblemDiagnostics } from './problems/ProblemDiagnostics';
import { createSharedPlatform } from './platform/createPlatform';
import type { AcadusShell } from './shell/AcadusShell';
import { FEATURE_ACTIVATORS } from './shell/features';
import { CORE_REGISTRATIONS } from './shell/registrations';
import { StartupRunner } from './shell/startup';
import { registerPlaceholderViews } from './shell/views';
import { FRESHNESS_SCHEME, FreshnessDocuments } from './staleness/FreshnessDocuments';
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
  /** Milliseconds spent in each step of `activate`, in order. Read it when the activation budget is at risk. */
  readonly activationPhases: Readonly<Record<string, number>>;
  /** The shell, for the integration tests and for the workstreams' own tests. Not a public API. */
  readonly shell: AcadusShell;
  /** The status bar item's current content. */
  statusBar(): { text: string; tooltip: string; visible: boolean };
}

/** The activation budget of the tiny fixture project, in milliseconds (checked by the integration test). */
export const ACTIVATION_BUDGET_MS = 50;

export async function activate(context: vscode.ExtensionContext): Promise<AcadusApi> {
  const started = performance.now();
  const phases: Record<string, number> = {};
  let last = started;
  const mark = (name: string): void => {
    const now = performance.now();
    phases[name] = Math.round((now - last) * 100) / 100;
    last = now;
  };
  const version = String((context.extension.packageJSON as { version: string }).version);

  const { platform, subscriptions } = createSharedPlatform(context);
  context.subscriptions.push(...subscriptions);
  mark('shared platform');
  const keys = new ContextKeys();
  const workspaces = new WorkspaceManager(platform, context, CORE_REGISTRATIONS, keys);
  context.subscriptions.push(workspaces);

  const problemDiagnostics = new ProblemDiagnostics();
  context.subscriptions.push(problemDiagnostics);
  context.subscriptions.push(
    workspaces.onDidChange((change) => {
      for (const removed of change.removed) problemDiagnostics.detach(removed);
    }),
  );
  const freshnessDocuments = new FreshnessDocuments();
  context.subscriptions.push(
    freshnessDocuments,
    vscode.workspace.registerTextDocumentContentProvider(FRESHNESS_SCHEME, freshnessDocuments),
  );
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
    problemDiagnostics,
    freshnessDocuments,
    notifications: new Notifications({
      prompts: platform.prompts,
      log: platform.log,
      runCommand: (id, ...args) => vscode.commands.executeCommand(id, ...args),
      openFile: async (path, line) => {
        const position = line === undefined ? undefined : new vscode.Position(line - 1, 0);
        await vscode.window.showTextDocument(vscode.Uri.file(path), {
          ...(position ? { selection: new vscode.Range(position, position) } : {}),
        });
      },
    }),
    claimView(viewId) {
      claimed.add(viewId);
      return new vscode.Disposable(() => claimed.delete(viewId));
    },
  };

  mark('shell');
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

  mark('commands');
  // The folder scan is the only awaited work: one stat per folder. Everything else is lazy.
  await workspaces.start();
  mark('folder scan');

  for (const activator of FEATURE_ACTIVATORS) {
    const disposable = activator(shell);
    if (disposable) context.subscriptions.push(disposable);
  }
  mark('features');
  context.subscriptions.push(...registerPlaceholderViews(claimed));
  const statusBar = new StatusBar(workspaces);
  context.subscriptions.push(statusBar);
  context.subscriptions.push(new CompileReporter(compileHub, workspaces, shell.notifications));
  const startup = new StartupRunner(shell);
  context.subscriptions.push(startup);
  startup.start();
  mark('status bar and startup');

  const activationMs = Math.round((performance.now() - started) * 100) / 100;
  const hostUptimeMs = Math.round(process.uptime() * 1000);
  const tracked = workspaces.list().length;
  platform.log.info(
    `Acadus ${version} activated in ${activationMs} ms, ${hostUptimeMs} ms after the extension host started. ` +
      `${tracked} folder${tracked === 1 ? '' : 's'} with ${MANIFEST_PATH}. Steps: ${JSON.stringify(phases)}.`,
  );
  return {
    version,
    activationMs,
    hostUptimeMs,
    activationPhases: phases,
    shell,
    statusBar: () => statusBar.current(),
  };
}

export async function deactivate(): Promise<void> {
  // Everything registered in activate is disposed through context.subscriptions. The knowledge base web
  // servers are child processes shared by the folders, and none may outlive the extension host.
  await disposeSharedKbWebServers();
}
