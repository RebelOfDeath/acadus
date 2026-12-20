import * as vscode from 'vscode';
import {
  PropagationServiceKey,
  ProvenanceGraphServiceKey,
  type AcadusWorkspace,
  type Disposable,
  preselectTarget,
  shouldAskForTarget,
} from '@acadus/core';
import { pickTarget } from '../forms/quickPicks';
import { toCheckResult, toTargetList } from '../exp/targetAdapter';
import { artifactIdFrom, producerIdFrom, runIdFrom, stringArgument } from './arguments';
import { OPEN_FILE_COMMAND } from './commandIds';
import { openProjectFile } from './files';
import { RUNS_LIMIT } from './runs/FileRunsSource';
import { runRow } from './runs/display';
import type { ViewsHost } from './host';
import type { Issue } from './model/issues';
import { artifactTarget, MANIFEST_FILE } from './model/navigation';
import type { ProvenanceNode } from './model/provenance';
import type { ProjectHub } from './ProjectHub';
import { OPEN_NODE_COMMAND } from './provenance/ProvenanceTree';
import { OPEN_ISSUE_COMMAND } from './issues/IssuesTree';

/** What a command that acts on the project of a view needs to find it. */
export interface CommandContext {
  readonly host: ViewsHost;
  readonly hub: ProjectHub;
  /** Replace the default regenerate flow (E1's flow with the rewrite review) when the shell provides one. */
  /** Tell the Zotero view to reload (`acadus.zotero.refresh`, after adding or removing a reference). */
  readonly reloadZotero: (scope: 'all' | 'tracked') => void;
  /** Show the Experiments view with an experiment selected. Resolves with whether the experiment is in the view. */
  readonly revealExperiment?: (id: string) => Promise<boolean>;
  /** The Record Result flow, with E5's form (`recordExperimentResult`). */
  readonly recordResult?: (workspace: AcadusWorkspace, experimentId: string) => Promise<void>;
  readonly regenerate?: (
    workspace: AcadusWorkspace,
    producerId: string,
    target: string | null,
  ) => Promise<void>;
}

function currentWorkspace(context: CommandContext): AcadusWorkspace | undefined {
  return context.hub.workspace;
}

async function noProject(): Promise<void> {
  // A notification stays until the user closes it, so nothing waits for it.
  void vscode.window.showInformationMessage(
    'No Acadus project is open. Open a folder with .acadus/manifest.yaml, or run Acadus: Initialize Research Project.',
  );
}

/** Open what a Provenance node stands for. Kotlin: `ProvenancePanel.navigateToSelected`. */
async function openNode(context: CommandContext, node: ProvenanceNode): Promise<void> {
  const workspace = currentWorkspace(context);
  if (!workspace) return;
  switch (node.kind) {
    case 'producer':
      await openProjectFile(workspace, { path: node.path ?? MANIFEST_FILE });
      return;
    case 'input':
      // A glob has no file to open.
      if (node.path && !/[*?[\]{}]/.test(node.path))
        await openProjectFile(workspace, { path: node.path });
      return;
    case 'artifact':
      if (node.artifactId) await openArtifact(context, workspace, node.artifactId);
      return;
    case 'binding':
      if (node.path) {
        await openProjectFile(workspace, {
          path: node.path,
          ...(node.offset !== undefined ? { offset: node.offset } : {}),
        });
      }
      return;
    case 'inputs':
      return;
  }
}

async function openArtifact(
  context: CommandContext,
  workspace: AcadusWorkspace,
  artifactId: string,
): Promise<boolean> {
  // The graph of the service is the current one; the snapshot of the view can be 150 ms behind it.
  const graph =
    workspace.tryGet(ProvenanceGraphServiceKey)?.graph() ??
    context.hub.context?.model.snapshot.graph;
  if (!graph) return false;
  const target = await artifactTarget(workspace, graph, artifactId);
  if (!target) {
    void vscode.window.showInformationMessage(`There is no file to open for ${artifactId} yet.`);
    return false;
  }
  return await openProjectFile(workspace, target);
}

async function openIssue(context: CommandContext, issue: Issue): Promise<void> {
  const workspace = currentWorkspace(context);
  if (!workspace) return;
  switch (issue.kind) {
    case 'stale':
    case 'unbound':
      if (issue.artifactId) await openArtifact(context, workspace, issue.artifactId);
      return;
    case 'unknown-id':
      if (issue.path) {
        await openProjectFile(workspace, {
          path: issue.path,
          ...(issue.offset !== undefined ? { offset: issue.offset } : {}),
        });
      }
      return;
    case 'problem':
      await openProjectFile(workspace, { path: issue.path ?? MANIFEST_FILE });
      return;
  }
}

async function afterRunAction(
  workspace: AcadusWorkspace,
  result: { ok: boolean; message?: string },
): Promise<void> {
  if (!result.ok && result.message) {
    void workspace.platform.prompts.notify({ level: 'warning', message: result.message });
  }
  workspace.platform.events.emit('runsChanged');
}

/**
 * The run for a palette command that got none: a quick pick of the project's runs, newest first. `undefined` when
 * there are none (a message says so) or the person dismissed it.
 */
export async function pickRun(context: CommandContext): Promise<string | undefined> {
  const view = context.hub.context;
  if (!view) {
    await noProject();
    return undefined;
  }
  const prompts = view.workspace.platform.prompts;
  const entries = await view.ports.runs.list(RUNS_LIMIT);
  if (entries.length === 0) {
    void prompts.notify({ level: 'info', message: 'There are no runs yet.' });
    return undefined;
  }
  return await prompts.pick(
    entries.map((entry) => {
      const row = runRow(entry);
      return {
        value: entry.runId,
        label: entry.producerId || entry.runId,
        description: [row.started, row.stateText].filter((part) => part !== '').join(' · '),
        detail: entry.runId,
      };
    }),
    { title: 'Choose a run', placeholder: 'Choose a run' },
  );
}

async function exportRun(context: CommandContext, runId: string): Promise<void> {
  const view = context.hub.context;
  if (!view) return;
  const prompts = view.workspace.platform.prompts;
  const result = await prompts.withProgress(
    { title: 'Exporting run for acadus-kb', location: 'window', cancellable: false },
    () => view.ports.runs.export(runId),
  );
  if (!result.ok) {
    void prompts.notify({ level: 'warning', message: `Run not exported: ${result.message}` });
    return;
  }
  const path = result.path;
  void prompts
    .notify({
      level: 'info',
      message: `Run exported for acadus-kb: ${path}`,
      actions: [{ id: 'open', label: 'Open File' }],
    })
    .then((answer) =>
      answer === 'open' ? openProjectFile(view.workspace, { path }, { preview: false }) : undefined,
    );
}

/**
 * Ask which acadus-exp target a run uses. `always` is the "Regenerate on Target…" menu item, which asks whenever a
 * valid target exists; a plain run asks only with more than one (parity item RUN-36). The choice is remembered for
 * the producer, and the implicit local target means passing none. Kotlin: `TargetPicker.choose`.
 */
export async function chooseTarget(
  context: CommandContext,
  options: { producerId: string; experimentTarget?: string | null; title: string; always: boolean },
): Promise<{ cancelled: true } | { cancelled: false; target: string | null }> {
  const view = context.hub.context;
  if (!view) return { cancelled: true };
  const { workspace, ports } = view;
  const prompts = workspace.platform.prompts;
  const catalog = await ports.targets.list();
  if (catalog.error) {
    if (!options.always) return { cancelled: false, target: null };
    void prompts.notify({ level: 'warning', message: catalog.error });
    return { cancelled: true };
  }
  const valid = catalog.targets.filter((target) => target.valid);
  if (options.always && valid.length === 0) {
    void prompts.notify({
      level: 'warning',
      message: 'No valid acadus-exp target is configured.',
    });
    return { cancelled: true };
  }
  if (!options.always && !shouldAskForTarget('acadus-exp', catalog)) {
    return { cancelled: false, target: null };
  }
  const producer = view.model.snapshot.graph.producers.find((p) => p.id === options.producerId);
  const last = workspace.platform.state.get('acadus.lastTargets')[options.producerId];
  const initialTarget = preselectTarget(
    catalog,
    last,
    options.experimentTarget ?? producer?.target,
  );
  const list = toTargetList(catalog);
  const choice = await pickTarget({
    producerId: options.producerId,
    list,
    initial: list.targets.find((t) => t.name === initialTarget?.name),
    check: async (name) => toCheckResult(await ports.targets.check(name ?? null)),
  });
  if (!choice) return { cancelled: true };
  const name = choice.implicit ? null : choice.name;
  const remembered = { ...workspace.platform.state.get('acadus.lastTargets') };
  if (name) remembered[options.producerId] = name;
  else delete remembered[options.producerId];
  await workspace.platform.state.update('acadus.lastTargets', remembered);
  return { cancelled: false, target: name };
}

async function regenerateOnTarget(context: CommandContext, argument: unknown): Promise<void> {
  const view = context.hub.context;
  const producerId = producerIdFrom(argument);
  if (!view) return await noProject();
  if (!producerId) return;
  const choice = await chooseTarget(context, {
    producerId,
    title: `Run ${producerId} on a target`,
    always: true,
  });
  if (choice.cancelled) return;
  if (context.regenerate) {
    await context.regenerate(view.workspace, producerId, choice.target);
    return;
  }
  await regenerateDirectly(view.workspace, producerId, choice.target);
}

/** The flow without E1's rewrite review: run the producer on the target and say what happened. */
async function regenerateDirectly(
  workspace: AcadusWorkspace,
  producerId: string,
  target: string | null,
): Promise<void> {
  const propagation = workspace.tryGet(PropagationServiceKey);
  const prompts = workspace.platform.prompts;
  if (!propagation) {
    void prompts.notify({
      level: 'info',
      message: 'Regenerating a producer is not available in this build yet.',
    });
    return;
  }
  const result = await prompts.withProgress({ title: `Regenerating ${producerId}` }, (operation) =>
    propagation.regenerateProducer(producerId, operation, { target }),
  );
  void prompts.notify({
    level: 'info',
    message: `Regenerated ${producerId}: ${result.updatedArtifacts.length} artifacts updated, ${result.proposedRewrites.length} rewrites proposed.`,
  });
}

async function checkTarget(context: CommandContext, argument: unknown): Promise<void> {
  const view = context.hub.context;
  const producerId = producerIdFrom(argument);
  if (!view) return await noProject();
  const { workspace, ports } = view;
  const prompts = workspace.platform.prompts;
  const producer = view.model.snapshot.graph.producers.find((p) => p.id === producerId);
  const last = producerId
    ? workspace.platform.state.get('acadus.lastTargets')[producerId]
    : undefined;
  const target = last ?? producer?.target ?? null;
  const result = await prompts.withProgress(
    { title: `Checking target ${target ?? ''}`.trim(), location: 'window' },
    () => ports.targets.check(target),
  );
  const ok = result.error === undefined && result.failed === 0;
  const lines = result.error
    ? result.error
    : result.checks.length === 0
      ? 'No checks were reported.'
      : result.checks.map((c) => `[${c.status}] ${c.check}: ${c.message}`).join('\n');
  void prompts.notify({
    level: ok ? 'info' : 'warning',
    message: `Target ${result.target || target || ''}`.trim(),
    detail: (ok ? 'All checks passed.\n\n' : '') + lines,
  });
}

type Handler = (...args: unknown[]) => unknown;

/** The commands of the Provenance, Issues and Runs views, and the internal commands tree items run. */
export function registerCoreViewCommands(context: CommandContext): Disposable[] {
  const { host } = context;
  const internal = internalHandlers(context);
  return [
    ...Object.entries(internal).map(([id, handler]) => {
      const registration = vscode.commands.registerCommand(id, handler);
      return { dispose: () => void registration.dispose() };
    }),
    ...registerAll(host, coreViewHandlers(context)),
  ];
}

/** The handlers of the contributed commands of the Provenance, Issues and Runs views, and of the targets. */
export function coreViewHandlers(context: CommandContext): Record<string, Handler> {
  return {
    'acadus.goToManuscript': async (argument) => {
      const workspace = currentWorkspace(context);
      const artifactId = artifactIdFrom(argument);
      if (!workspace) return await noProject();
      if (artifactId) await openArtifact(context, workspace, artifactId);
    },
    'acadus.cancelRun': async (argument) => {
      const view = context.hub.context;
      const runId = runIdFrom(argument);
      if (!view || !runId) return;
      await afterRunAction(
        view.workspace,
        await view.workspace.platform.prompts.withProgress(
          { title: 'Cancelling run', location: 'window' },
          () => view.ports.runs.cancel(runId),
        ),
      );
    },
    'acadus.refreshRun': async (argument) => {
      const view = context.hub.context;
      const runId = runIdFrom(argument);
      if (!view || !runId) return;
      await afterRunAction(
        view.workspace,
        await view.workspace.platform.prompts.withProgress(
          { title: 'Refreshing run status', location: 'window' },
          () => view.ports.runs.refresh(runId),
        ),
      );
    },
    'acadus.exportRun': async (argument) => {
      const runId = runIdFrom(argument) ?? (await pickRun(context));
      if (runId) await exportRun(context, runId);
    },
    'acadus.regenerateOnTarget': (argument) => regenerateOnTarget(context, argument),
    'acadus.checkTarget': (argument) => checkTarget(context, argument),
  };
}

/** The commands that tree items and links run. */
function internalHandlers(context: CommandContext): Record<string, Handler> {
  return {
    [OPEN_NODE_COMMAND]: (node) => openNode(context, node as ProvenanceNode),
    [OPEN_ISSUE_COMMAND]: (issue) => openIssue(context, issue as Issue),
    [OPEN_FILE_COMMAND]: async (path, offset) => {
      const workspace = currentWorkspace(context);
      const relative = stringArgument(path);
      if (!workspace || !relative) return false;
      return await openProjectFile(workspace, {
        path: relative,
        ...(typeof offset === 'number' ? { offset } : {}),
      });
    },
  };
}

/**
 * Register a table of handlers. A command another part already registered (the shell's table may have wired it
 * first) is logged and skipped, so one clash cannot stop the views from starting.
 */
export function registerAll(
  host: ViewsHost,
  table: Readonly<Record<string, Handler>>,
): Disposable[] {
  const registered: Disposable[] = [];
  for (const [id, handler] of Object.entries(table)) {
    try {
      registered.push(host.registerCommand(id, handler));
    } catch (error) {
      host.log.warn(
        `The command ${id} was not registered: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return registered;
}
