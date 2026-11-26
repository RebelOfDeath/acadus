import * as vscode from 'vscode';
import {
  bindFigure,
  ExperimentPromotionError,
  ExperimentPromotionKey,
  ProvenanceGraphServiceKey,
  ToolError,
} from '@acadus/core';
import type { AcadusShell } from '../shell/AcadusShell';
import { targetWorkspace } from '../commands/targets';
import { figureChoice, isBoundByLineAbove } from './bindFigure';
import { isTexDocument } from './env';
import { lineHasIncludegraphics } from './scan';
import { toggleLinkCommand, toggleStyleCommand } from './toggleCommands';

type Handler = (shell: AcadusShell, ...args: unknown[]) => unknown;

function uriFrom(argument: unknown): vscode.Uri | undefined {
  if (argument instanceof vscode.Uri) return argument;
  if (typeof argument === 'string' && /^[a-z][a-z0-9+.-]*:/i.test(argument)) {
    return vscode.Uri.parse(argument);
  }
  return undefined;
}

function artifactIdFrom(argument: unknown): string | undefined {
  if (typeof argument === 'string' && argument !== '') return argument;
  if (typeof argument === 'object' && argument !== null) {
    const id = (argument as { artifactId?: unknown }).artifactId;
    if (typeof id === 'string' && id !== '') return id;
  }
  return undefined;
}

/** The message when no figure is declared. The Kotlin text points to Alt+Enter, which is the Quick Fix here. */
export const NO_FIGURES_MESSAGE =
  'No figure artifacts declared. Use the Quick Fix on a Python call to declare one first.';

/**
 * Bind as Figure (MAN-28): pick a declared figure and put `% acadus:figure id=<id>` above the
 * `\includegraphics` line, with the line's indentation, in one undoable edit, then save. A line that a comment
 * binds already is left alone, as in the agent tool (PORT_NOTES).
 */
async function bindFigureCommand(
  shell: AcadusShell,
  uriArgument?: unknown,
  lineArgument?: unknown,
): Promise<void> {
  const uri = uriFrom(uriArgument) ?? vscode.window.activeTextEditor?.document.uri;
  if (!uri) return;
  const document = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
  if (!document || !isTexDocument(document)) return;
  const editor = vscode.window.visibleTextEditors.find((e) => e.document === document);
  const line =
    typeof lineArgument === 'number' ? lineArgument : (editor?.selection.active.line ?? 0);
  if (line < 0 || line >= document.lineCount) return;
  if (!lineHasIncludegraphics(document.lineAt(line).text)) return;

  const { prompts } = shell.platform;
  const workspace = shell.workspaces.forUri(uri);
  if (!workspace) {
    await prompts.notify({
      level: 'info',
      message:
        'No Acadus project is open. Open a folder with .acadus/manifest.yaml, or run Acadus: Initialize Research Project.',
    });
    return;
  }
  const graph = workspace.tryGet(ProvenanceGraphServiceKey);
  const figures =
    graph
      ?.graph()
      .producers.flatMap((producer) => producer.artifacts)
      .filter((artifact) => artifact.kind === 'figure') ?? [];
  if (figures.length === 0) {
    await prompts.notify({ level: 'info', message: NO_FIGURES_MESSAGE });
    return;
  }
  const lines = document.getText().split(/\r?\n/);
  if (isBoundByLineAbove(lines, line)) {
    await prompts.notify({
      level: 'info',
      message: `Line ${line + 1} is already bound: ${(lines[line - 1] ?? '').trim()}`,
    });
    return;
  }
  const chosen = await prompts.pick(
    figures.map((artifact) => ({ value: artifact.id, label: figureChoice(artifact) })),
    { title: 'Bind Image to Figure Artifact' },
  );
  if (chosen === undefined) return;
  try {
    // `bindFigure` of core takes the path relative to the project, as the agent tool does.
    await bindFigure(workspace, workspace.relativeOf(uri.fsPath) ?? uri.fsPath, line + 1, chosen);
  } catch (error) {
    if (error instanceof ToolError) {
      await prompts.notify({ level: 'warning', message: error.message });
      return;
    }
    throw error;
  }
}

/** Update to the latest result (ACT-44, XC-18, IDX-18): a cancellable task, then an `Experiment result` message. */
async function updateToLatestResult(shell: AcadusShell, argument?: unknown): Promise<void> {
  const artifactId = artifactIdFrom(argument);
  if (artifactId === undefined) return;
  const workspace = await targetWorkspace(shell, uriFrom(argument));
  if (!workspace) return;
  const promotion = workspace.tryGet(ExperimentPromotionKey);
  const { prompts } = shell.platform;
  if (!promotion) {
    await prompts.notify({
      level: 'info',
      message: 'Acadus: Update to the Latest Result is not available in this build yet.',
    });
    return;
  }
  try {
    const message = await prompts.withProgress(
      { title: `Acadus: updating ${artifactId} to the latest result`, cancellable: true },
      (operation) => promotion.updateToLatest(artifactId, operation),
    );
    void prompts.notify({ level: 'info', message: `Experiment result: ${message}` });
  } catch (error) {
    if (error instanceof ExperimentPromotionError) {
      void prompts.notify({
        level: 'warning',
        message: `Experiment result: ${error.message || 'The update failed.'}`,
      });
      return;
    }
    throw error;
  }
}

/** The handlers of the commands that `package.json` declares and this folder owns. */
export const editorHandlers: Readonly<Record<string, Handler>> = {
  'acadus.bindFigure': bindFigureCommand,
  'acadus.toggleBold': () => toggleStyleCommand('textbf'),
  'acadus.toggleItalic': () => toggleStyleCommand('textit'),
  'acadus.toggleUnderline': () => toggleStyleCommand('underline'),
  'acadus.toggleLink': (shell) => toggleLinkCommand(shell),
  'acadus.updateToLatestResult': updateToLatestResult,
};
