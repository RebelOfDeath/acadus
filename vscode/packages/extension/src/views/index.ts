import * as vscode from 'vscode';
import {
  KbTabOpenerKey,
  PropagationServiceKey,
  resolveSettings,
  type Disposable,
} from '@acadus/core';
import type { AcadusShell } from '../shell/AcadusShell';
import { handlers, notAvailableMessage } from '../commands/CommandRegistry';
import { formsOf } from '../forms';
import { reviewResults } from '../run/rewriteFlow';
import { recordExperimentResult } from './experiments/recordResult';
import { AcadusWebviewViewProvider } from './AcadusWebviewView';
import { corePorts } from './corePorts';
import { experimentsHandlers } from './experiments/commands';
import { ExperimentsController } from './experiments/ExperimentsController';
import { GlobalStateHints } from './Hints';
import {
  coreViewHandlers,
  registerAll,
  registerCoreViewCommands,
  type CommandContext,
} from './commands';
import type { ViewsHost } from './host';
import { IssuesTreeProvider, issuesBadge, issuesMessage } from './issues/IssuesTree';
import { OnboardingTracker } from './OnboardingTracker';
import { OverviewController } from './overview/OverviewController';
import { ProjectHub } from './ProjectHub';
import { ProvenanceTreeProvider } from './provenance/ProvenanceTree';
import { RunsController } from './runs/RunsController';
import type { ControllerEnvironment } from './ViewController';
import { ZoteroController } from './zotero/ZoteroController';
import { zoteroHandlers } from './zotero/commands';

/** Every contributed command the views handle, by id. The shell's command registry gets these handlers. */
export function viewCommandHandlers(
  context: CommandContext,
): Record<string, (...args: unknown[]) => unknown> {
  return {
    ...coreViewHandlers(context),
    ...experimentsHandlers(context),
    ...zoteroHandlers(context),
  };
}

export type { ViewsHost, WorkspaceSource, ViewsLog } from './host';
export type { ViewPorts } from './ports';
export { producerIdFrom, artifactIdFrom, runIdFrom, experimentIdFrom } from './arguments';

/** The webview pages, by view id. The bundles are built from `packages/webview-ui/src/views/*.entry.tsx`. */
const WEBVIEWS = [
  { id: 'acadus.overview', title: 'Acadus Overview', entry: 'views/overview.entry' },
  { id: 'acadus.runs', title: 'Acadus Runs', entry: 'views/runs.entry' },
  { id: 'acadus.experiments', title: 'Acadus Experiments', entry: 'views/experiments.entry' },
  { id: 'acadus.zotero', title: 'Acadus Zotero', entry: 'views/zotero.entry' },
] as const;

/** A watcher over a folder of the project, for changes made by other programs (acadus-exp writes run records). */
function watchFiles(root: string, glob: string, onChange: () => void): Disposable {
  const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, glob));
  const subscriptions = [
    watcher.onDidCreate(onChange),
    watcher.onDidChange(onChange),
    watcher.onDidDelete(onChange),
  ];
  return {
    dispose() {
      for (const subscription of subscriptions) subscription.dispose();
      watcher.dispose();
    },
  };
}

export interface RegisteredViews extends vscode.Disposable {
  /** What the integration tests look at. Not part of the extension's API. */
  readonly testing: {
    readonly hub: ProjectHub;
    readonly provenance: ProvenanceTreeProvider;
    readonly issues: IssuesTreeProvider;
    readonly issuesView: vscode.TreeView<unknown>;
    readonly provenanceView: vscode.TreeView<unknown>;
  };
}

/**
 * Registers the sidebar views of Acadus: the Provenance and Issues trees, and the Overview, Runs, Experiments and
 * Zotero webview views, with their commands and the Problems panel diagnostics. Everything refreshes from the
 * workspace's events, coalesced for 150 ms, and nothing polls.
 */
export function registerViews(
  host: ViewsHost,
  options: {
    regenerate?: CommandContext['regenerate'];
    recordResult?: CommandContext['recordResult'];
  } = {},
): RegisteredViews {
  const disposables: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const hub = own(new ProjectHub(host));
  const hints = new GlobalStateHints(host.context.globalState);
  const reload = own(new vscode.EventEmitter<'all' | 'tracked'>());
  /** The page of the Experiments view that is open, if any; a reveal reaches it through this. */
  let experimentsPage: ExperimentsController | undefined;
  const commandContext: CommandContext = {
    host,
    hub,
    reloadZotero: (scope) => reload.fire(scope),
    revealExperiment: async (id) => {
      // Showing the view creates its page when it was never open; the controller sends the choice with its state.
      await vscode.commands.executeCommand('acadus.experiments.focus');
      for (let i = 0; i < 50 && !experimentsPage; i++) await new Promise((r) => setTimeout(r, 40));
      if (!experimentsPage) return false;
      experimentsPage.reveal(id);
      return true;
    },
    ...(options.regenerate ? { regenerate: options.regenerate } : {}),
    ...(options.recordResult ? { recordResult: options.recordResult } : {}),
  };
  /** The environment of one view: its log lines carry the view id. */
  const envFor = (viewId: string): ControllerEnvironment => ({
    log: {
      info: (message) => host.log.info(`${viewId}: ${message}`),
      warn: (message) => host.log.warn(`${viewId}: ${message}`),
      error: (message) => host.log.error(`${viewId}: ${message}`),
    },
    execute: (id, args) => vscode.commands.executeCommand(id, ...args),
  });

  // Trees.
  own(host.claimView('acadus.provenance'));
  const provenance = own(new ProvenanceTreeProvider(hub));
  const provenanceView = own(
    vscode.window.createTreeView('acadus.provenance', {
      treeDataProvider: provenance,
      showCollapseAll: true,
    }),
  );
  const describeProject = () => {
    provenanceView.description =
      host.workspaces.list().length > 1 ? hub.workspace?.name : undefined;
  };
  describeProject();
  own(hub.onDidChangeProject(describeProject));

  own(host.claimView('acadus.issues'));
  const issues = own(new IssuesTreeProvider(hub));
  const issuesView = own(
    vscode.window.createTreeView('acadus.issues', { treeDataProvider: issues }),
  );
  const showIssues = (list: readonly { kind: string }[]) => {
    issuesView.badge = issuesBadge(list.length);
    issuesView.message = issuesMessage(issuesView.message, list, {
      live: hub.context?.model.snapshot.live === true,
      visible: issuesView.visible,
      takeHint: () => hints.takeOnce('acadus.gotit.stale'),
    });
  };
  own(issues.onDidRebuild(showIssues));
  own(issuesView.onDidChangeVisibility(() => showIssues(issues.current)));
  showIssues(issues.current);

  const commandRan = own(new vscode.EventEmitter<void>());
  const overview = envFor('acadus.overview');
  const overviewEnv: ControllerEnvironment = {
    ...overview,
    execute: async (id, args) => {
      try {
        return await overview.execute(id, args);
      } finally {
        commandRan.fire();
      }
    },
  };

  // Webview views.
  const providers: Record<
    string,
    (webview: vscode.Webview) => { dispose(): void; setVisible(v: boolean): void }
  > = {
    'acadus.overview': (webview) =>
      new OverviewController(webview, overviewEnv, hub, {
        workspace: async () => await host.workspaces.active?.(),
        resources: host.resources,
        onDidChange: (listener) => {
          const subscriptions = [
            // Something may have been installed or created elsewhere, or by a command of the view.
            vscode.window.onDidChangeWindowState((state) => {
              if (state.focused) listener();
            }),
            commandRan.event(() => listener()),
            vscode.workspace.onDidChangeWorkspaceFolders(() => listener()),
          ];
          return vscode.Disposable.from(...subscriptions);
        },
      }).start(),
    'acadus.runs': (webview) =>
      new RunsController(webview, envFor('acadus.runs'), {
        hub,
        hints,
        watchRuns: (root, onChange) => watchFiles(root, '.acadus/runs/*.json', onChange),
      }).start(),
    'acadus.experiments': (webview) => {
      const page = new ExperimentsController(webview, envFor('acadus.experiments'), {
        hub,
        watchExperiments: (root, onChange) => watchFiles(root, '.acadus/experiments/**', onChange),
      }).start();
      experimentsPage = page;
      const dispose = page.dispose.bind(page);
      page.dispose = () => {
        if (experimentsPage === page) experimentsPage = undefined;
        dispose();
      };
      return page;
    },
    'acadus.zotero': (webview) =>
      new ZoteroController(webview, envFor('acadus.zotero'), {
        hub,
        onReload: (listener) => reload.event(listener),
      }).start(),
  };
  for (const spec of WEBVIEWS) {
    own(host.claimView(spec.id));
    const create = providers[spec.id];
    if (!create) continue;
    own(
      vscode.window.registerWebviewViewProvider(
        spec.id,
        new AcadusWebviewViewProvider(host.context, spec, (webview) => create(webview) as never),
        { webviewOptions: { retainContextWhenHidden: false } },
      ),
    );
  }

  // Commands.
  for (const item of registerCoreViewCommands(commandContext)) own(item);
  for (const item of registerAll(host, {
    ...experimentsHandlers(commandContext),
    ...zoteroHandlers(commandContext),
  })) {
    own(item);
  }
  own(new OnboardingTracker(host));

  return {
    dispose: () =>
      disposables
        .splice(0)
        .reverse()
        .forEach((d) => d.dispose()),
    testing: {
      hub,
      provenance,
      issues,
      issuesView: issuesView,
      provenanceView: provenanceView,
    },
  };
}

/**
 * The feature activator E1's shell calls (`src/areas/views.ts`). It adapts the shell to {@link ViewsHost}: the
 * shell's command registry takes the handlers, its workspace manager is the workspace source, and the ports come
 * from the core services that are registered in each workspace.
 */
export function activateViews(shell: AcadusShell): RegisteredViews {
  const host: ViewsHost = {
    context: shell.context,
    log: shell.log,
    workspaces: {
      list: () => shell.workspaces.list(),
      forUri: (uri) => shell.workspaces.forUri(uri),
      onDidChange: shell.workspaces.onDidChange,
      active: async () => {
        const uri = vscode.window.activeTextEditor?.document.uri;
        const folder =
          (uri ? vscode.workspace.getWorkspaceFolder(uri) : undefined) ??
          vscode.workspace.workspaceFolders?.[0];
        return folder ? await shell.workspaces.ensure(folder) : undefined;
      },
    },
    resources: shell.platform.resources,
    claimView: (id) => shell.claimView(id),
    registerCommand: (id, handler) =>
      shell.commands.add(handlers({ [id]: (_shell, ...args) => handler(...args) })),
    setContext: (key, value) => shell.contextKeys.set(key, value as boolean),
    ports: corePorts,
  };
  return registerViews(host, {
    // Record Result asks E5's form, then records through the result recorder of C5.
    recordResult: (workspace, experimentId) =>
      recordExperimentResult(
        {
          workspace,
          form: (data) => formsOf(shell).recordResult(data),
          openKnowledgeBase: (route) => workspace.tryGet(KbTabOpenerKey)?.openKnowledgeBase(route),
        },
        experimentId,
      ),
    // "Regenerate on Target…" runs the producer like the other regenerate commands and hands the result to the
    // rewrite review of the shell.
    regenerate: async (workspace, producerId, target) => {
      const propagation = workspace.tryGet(PropagationServiceKey);
      if (!propagation) {
        await shell.platform.prompts.notify({
          level: 'info',
          message: notAvailableMessage('Acadus: Regenerate on Target…'),
        });
        return;
      }
      const result = await shell.platform.prompts.withProgress(
        { title: `Regenerating ${producerId}`, cancellable: true },
        (operation) => propagation.regenerateProducer(producerId, operation, { target }),
      );
      await reviewResults(workspace, shell.notifications, [result], {
        timeoutSeconds: resolveSettings((key) => workspace.platform.settings.get(key))
          .executionTimeoutSeconds,
      });
    },
  });
}
