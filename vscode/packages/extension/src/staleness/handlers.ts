import * as vscode from 'vscode';
import { explainFreshness, ProvenanceGraphServiceKey } from '@acadus/core';
import { notAvailableMessage } from '../commands/CommandRegistry';
import { targetWorkspace } from '../commands/targets';
import type { AcadusShell } from '../shell/AcadusShell';
import { freshnessDocumentName, freshnessMarkdown } from './freshnessMarkdown';

/** The producer an argument names: a string id or an object (a view item) with `producerId`. */
function producerIdOf(argument: unknown): string | undefined {
  if (typeof argument === 'string' && argument !== '') return argument;
  if (typeof argument === 'object' && argument !== null) {
    const id = (argument as { producerId?: unknown }).producerId;
    if (typeof id === 'string' && id !== '') return id;
  }
  return undefined;
}

/**
 * Explain Freshness (ACT-50, PRV-33): per artifact whether it is fresh, and whether the inputs hash still
 * matches, from core's live report. Shown as a read-only Markdown document until workstream E5's form lands.
 * The producer comes from the argument, else from a quick pick.
 */
async function explain(shell: AcadusShell, argument?: unknown): Promise<void> {
  const workspace = await targetWorkspace(
    shell,
    typeof argument === 'string' ? undefined : argument,
  );
  if (!workspace) return;
  const graph = workspace.tryGet(ProvenanceGraphServiceKey);
  const { prompts } = shell.platform;
  if (!graph) {
    await prompts.notify({
      level: 'info',
      message: notAvailableMessage('Acadus: Explain Freshness'),
    });
    return;
  }
  let producerId = producerIdOf(argument);
  producerId ??= await prompts.pick(
    graph.graph().producers.map((producer) => ({
      value: producer.id,
      label: producer.id,
      description: producer.script,
    })),
    { title: 'Explain the freshness of which producer?' },
  );
  if (producerId === undefined) return;
  const id = producerId;
  const report = await prompts.withProgress(
    { title: 'Checking freshness', location: 'window', cancellable: false },
    () => explainFreshness(workspace, id),
  );
  if (!report) {
    await prompts.notify({ level: 'warning', message: `Unknown producer: ${id}` });
    return;
  }
  const uri = shell.freshnessDocuments.set(freshnessDocumentName(id), freshnessMarkdown(report));
  await vscode.window.showTextDocument(uri, { preview: true });
}

export const stalenessHandlers = {
  'acadus.explainFreshness': explain,
} as const;
