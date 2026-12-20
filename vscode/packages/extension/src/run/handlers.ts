import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  ProvenanceGraphServiceKey,
  PropagationServiceKey,
  RunRecordStoreKey,
  TargetCatalogKey,
  lastTarget,
  rememberTarget,
  type PropagationResult,
  resolveSettings,
} from '@acadus/core';
import { notAvailableMessage } from '../commands/CommandRegistry';
import { targetWorkspace } from '../commands/targets';
import type { AcadusShell } from '../shell/AcadusShell';
import { producerIdFrom } from '../views/arguments';
import { bindingIdOnLine } from './caretBinding';
import { toCheckResult, toTargetList } from '../exp/targetAdapter';
import { pickTarget, preselectTarget, shouldAskForTarget } from '../forms';
import { logFileOf, runIdOf } from './runLogs';
import { reviewResults } from './rewriteFlow';

function timeoutSeconds(workspace: AcadusWorkspace): number {
  return resolveSettings((key) => workspace.platform.settings.get(key)).executionTimeoutSeconds;
}

async function notAvailable(shell: AcadusShell, title: string): Promise<undefined> {
  await shell.platform.prompts.notify({ level: 'info', message: notAvailableMessage(title) });
  return undefined;
}

/** The artifact id bound on the caret line of the active editor, with the editor's folder. */
function caretBinding(): { id: string; uri: vscode.Uri } | undefined {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return undefined;
  const line = editor.document.lineAt(editor.selection.active.line).text;
  const id = bindingIdOnLine(line);
  return id === undefined ? undefined : { id, uri: editor.document.uri };
}

async function finish(
  shell: AcadusShell,
  workspace: AcadusWorkspace,
  results: readonly PropagationResult[],
): Promise<void> {
  await reviewResults(workspace, shell.notifications, results, {
    timeoutSeconds: timeoutSeconds(workspace),
  });
}

/** Regenerate every stale producer, then review the proposed rewrites (ACT-04). */
async function regenerateAllStale(shell: AcadusShell, argument?: unknown): Promise<void> {
  const workspace = await targetWorkspace(shell, argument);
  if (!workspace) return;
  const propagation = workspace.tryGet(PropagationServiceKey);
  if (!propagation) {
    await notAvailable(shell, 'Acadus: Regenerate All Stale Artifacts');
    return;
  }
  const results = await shell.platform.prompts.withProgress(
    { title: 'Regenerating stale artifacts', cancellable: true },
    (operation) => propagation.regenerateAllStale(operation),
  );
  if (results.length === 0) {
    void shell.platform.prompts.notify({ level: 'info', message: 'Nothing is stale.' });
    return;
  }
  await finish(shell, workspace, results);
}

/**
 * The target to run a producer on (RUN-39, ACT-104). With acadus-exp as the runner and more than one valid
 * target, a quick pick offers them with the last choice first, and the choice is remembered for the producer.
 * Resolves `null` when no choice is needed (the runner decides) and `undefined` when the user dismissed it.
 */
async function chooseTarget(
  shell: AcadusShell,
  workspace: AcadusWorkspace,
  producerId: string,
  manifestTarget: string | null,
): Promise<string | null | undefined> {
  const catalog = workspace.tryGet(TargetCatalogKey);
  if (!catalog) return null;
  const runner = resolveSettings((key) => workspace.platform.settings.get(key)).runner;
  if (runner !== 'acadus-exp') return null;
  const list = toTargetList(await catalog.list());
  if (!shouldAskForTarget(runner, list)) return null;
  const { state } = workspace.platform;
  const picked = await pickTarget({
    producerId,
    list,
    initial: preselectTarget(list, lastTarget(state, producerId), manifestTarget ?? undefined),
    check: async (name) => toCheckResult(await catalog.check(name)),
  });
  if (picked === undefined) return undefined;
  // The implicit local target is chosen by passing none.
  await rememberTarget(state, producerId, picked.name);
  return picked.implicit ? null : picked.name;
}

/**
 * Regenerate a producer (ACT-05). The producer comes from the argument (a producer id, a view node, or the
 * Explain Freshness view's Regenerate button), else from the binding on the caret line. Does nothing without
 * either.
 */
async function regenerateElement(shell: AcadusShell, argument?: unknown): Promise<void> {
  const given = producerIdFrom(argument);
  const binding = given !== undefined ? undefined : caretBinding();
  if (given === undefined && !binding) return;
  const workspace = await targetWorkspace(shell, binding?.uri);
  if (!workspace) return;
  const graph = workspace.tryGet(ProvenanceGraphServiceKey);
  const propagation = workspace.tryGet(PropagationServiceKey);
  if (!graph || !propagation) {
    await notAvailable(shell, 'Acadus: Regenerate and Propagate');
    return;
  }
  const producer =
    given !== undefined
      ? graph.graph().producers.find((p) => p.id === given)
      : binding
        ? graph.producerForArtifact(binding.id)
        : undefined;
  if (!producer) {
    if (given !== undefined) {
      await shell.platform.prompts.notify({
        level: 'warning',
        message: `Producer '${given}' is not in the manifest.`,
      });
    }
    return;
  }
  const target = await chooseTarget(shell, workspace, producer.id, producer.target ?? null);
  if (target === undefined) return;
  const result = await shell.platform.prompts.withProgress(
    { title: `Regenerating ${producer.id}`, cancellable: true },
    (operation) =>
      propagation.regenerateProducer(producer.id, operation, target === null ? {} : { target }),
  );
  await finish(shell, workspace, [result]);
}

/**
 * Write the values of the outputs on disk into the manuscript without running the producer (ACT-06). The
 * producer comes from the argument (views, notifications), else from the binding on the caret line, else
 * from a quick pick (the Kotlin action did nothing without an editor; a chooser makes the Overview link
 * work).
 */
async function propagateFromOutputs(shell: AcadusShell, argument?: unknown): Promise<void> {
  // The producer comes as an id (a notification, an agent), or as the node or menu context of a view item.
  const given = producerIdFrom(argument);
  const binding = given !== undefined ? undefined : caretBinding();
  const workspace = await targetWorkspace(
    shell,
    binding?.uri ?? (given === undefined ? argument : undefined),
  );
  if (!workspace) return;
  const graph = workspace.tryGet(ProvenanceGraphServiceKey);
  const propagation = workspace.tryGet(PropagationServiceKey);
  if (!graph || !propagation) {
    await notAvailable(shell, 'Acadus: Propagate from Current Outputs');
    return;
  }
  let producerId = given;
  if (producerId === undefined && binding) producerId = graph.producerForArtifact(binding.id)?.id;
  if (producerId === undefined) {
    producerId = await shell.platform.prompts.pick(
      graph.graph().producers.map((producer) => ({
        value: producer.id,
        label: producer.id,
        description: producer.script,
      })),
      { title: 'Propagate from current outputs of which producer?' },
    );
  }
  if (producerId === undefined) return;
  const id = producerId;
  const result = await shell.platform.prompts.withProgress(
    { title: 'Propagate from Current Outputs', cancellable: true },
    (operation) => propagation.propagateOnly(id, operation),
  );
  await finish(shell, workspace, [result]);
}

/**
 * Open the log of a run: its stderr file, else its stdout file (ACT-55, ACT-84). The run is looked up in the
 * tracked folders, since a run id carries no folder.
 */
async function openRunLogs(shell: AcadusShell, argument?: unknown): Promise<boolean> {
  const runId = runIdOf(argument);
  if (runId === undefined) return false;
  for (const workspace of shell.workspaces.list()) {
    const store = workspace.tryGet(RunRecordStoreKey);
    const found = await store?.find(runId);
    if (!store || !found) continue;
    const name = logFileOf(found.record);
    if (name === undefined) {
      void shell.platform.prompts.notify({
        level: 'info',
        message: `Run ${runId} has no log files yet.`,
      });
      return false;
    }
    await vscode.window.showTextDocument(
      vscode.Uri.file(workspace.resolve('.acadus', 'runs', name)),
      {
        preview: false,
      },
    );
    return true;
  }
  void shell.platform.prompts.notify({ level: 'info', message: `Run ${runId} was not found.` });
  return false;
}

type Handler = (shell: AcadusShell, ...args: unknown[]) => unknown;

export const runHandlers: Readonly<Record<string, Handler>> = {
  'acadus.regenerateAllStale': regenerateAllStale,
  'acadus.regenerateElement': regenerateElement,
  'acadus.propagateFromOutputs': propagateFromOutputs,
  'acadus.openRunLogs': openRunLogs,
};
