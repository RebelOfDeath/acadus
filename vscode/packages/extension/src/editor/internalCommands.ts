import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  PropagationServiceKey,
  ProvenanceGraphServiceKey,
  resolveSettings,
} from '@acadus/core';
import { acceptRuleAt, suggestWordingAt } from './ruleCommands';
import { reviewResults } from '../run/rewriteFlow';
import type { AcadusShell } from '../shell/AcadusShell';

function toUri(argument: unknown): vscode.Uri | undefined {
  if (argument instanceof vscode.Uri) return argument;
  if (typeof argument === 'string' && /^[a-z][a-z0-9+.-]*:/i.test(argument)) {
    return vscode.Uri.parse(argument);
  }
  return undefined;
}

function workspaceFor(
  shell: AcadusShell,
  uri: vscode.Uri | undefined,
): AcadusWorkspace | undefined {
  const target = uri ?? vscode.window.activeTextEditor?.document.uri;
  return target ? shell.workspaces.forUri(target) : undefined;
}

/**
 * Regenerate and Propagate for a named artifact (the code lens, the quick fix and the hover link; MAN-27,
 * RUN-45). `acadus.regenerateElement` reads the caret line, which a lens click does not move, so these
 * actions carry the artifact. The producer runs in a cancellable task, then the rewrite review opens.
 */
export async function regenerateArtifact(
  shell: AcadusShell,
  uriArgument: unknown,
  artifactId: unknown,
): Promise<void> {
  if (typeof artifactId !== 'string') return;
  const workspace = workspaceFor(shell, toUri(uriArgument));
  if (!workspace) return;
  const graph = workspace.tryGet(ProvenanceGraphServiceKey);
  const propagation = workspace.tryGet(PropagationServiceKey);
  const { prompts } = shell.platform;
  if (!graph || !propagation) {
    await prompts.notify({
      level: 'info',
      message: 'Acadus: Regenerate and Propagate is not available in this build yet.',
    });
    return;
  }
  const producer = graph.producerForArtifact(artifactId);
  if (!producer) return;
  const result = await prompts.withProgress(
    { title: `Regenerate and Propagate: ${producer.id}`, cancellable: true },
    (operation) => propagation.regenerateProducer(producer.id, operation, {}),
  );
  await reviewResults(workspace, shell.notifications, [result], {
    timeoutSeconds: resolveSettings((key) => workspace.platform.settings.get(key))
      .executionTimeoutSeconds,
  });
}

/** Go to Producer: open the script of the artifact's producer, or the manifest for a producer without a script. */
export async function goToProducer(
  shell: AcadusShell,
  artifactId: unknown,
  uriArgument?: unknown,
): Promise<void> {
  if (typeof artifactId !== 'string') return;
  const workspace = workspaceFor(shell, toUri(uriArgument));
  const producer = workspace?.tryGet(ProvenanceGraphServiceKey)?.producerForArtifact(artifactId);
  if (!workspace || !producer) return;
  const relative = producer.script !== '' ? producer.script : '.acadus/manifest.yaml';
  const target = vscode.Uri.file(workspace.resolve(relative));
  try {
    await vscode.window.showTextDocument(target, { preview: false });
  } catch {
    void shell.platform.prompts.notify({
      level: 'warning',
      message: `The script of producer '${producer.id}' could not be opened: ${relative}`,
    });
  }
}

/** Register the commands that only the lenses, quick fixes and hover links call. */
export function registerInternalCommands(shell: AcadusShell): vscode.Disposable {
  return vscode.Disposable.from(
    vscode.commands.registerCommand('acadus.editor.regenerate', (...args: unknown[]) =>
      regenerateArtifact(shell, args[0], args[1]).catch((error: unknown) =>
        reportFailure(shell, 'Regenerate and Propagate', error),
      ),
    ),
    vscode.commands.registerCommand('acadus.editor.acceptRule', (...args: unknown[]) =>
      acceptRuleAt(shell, toUri(args[0]), args[1]).catch((error: unknown) =>
        reportFailure(shell, 'Accept Rule', error),
      ),
    ),
    vscode.commands.registerCommand('acadus.editor.suggestWording', (...args: unknown[]) =>
      suggestWordingAt(shell, toUri(args[0]), args[1]).catch((error: unknown) =>
        reportFailure(shell, 'Suggest Wording', error),
      ),
    ),
    vscode.commands.registerCommand('acadus.goToProducer', (...args: unknown[]) =>
      goToProducer(shell, args[0], args[1]).catch((error: unknown) =>
        reportFailure(shell, 'Go to Producer', error),
      ),
    ),
  );
}

function reportFailure(shell: AcadusShell, title: string, error: unknown): void {
  const text = error instanceof Error ? error.message : String(error);
  shell.log.error(`${title} failed: ${text}`);
  void vscode.window.showErrorMessage(`${title} failed: ${text}`);
}
