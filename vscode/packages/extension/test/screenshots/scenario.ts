import { appendFile, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { RecordingWindow, acceptEveryReview, getExtension, sleep, waitFor } from '../suite/util';

/**
 * The scenario behind `../docs/images/vscode/editor/`. It runs inside the VS Code that `capture.mjs` starts, sets the
 * iris example up (everything produced, then the EDA script edited so its results are stale), puts the
 * manuscript on screen and asks the driver for a screenshot at each step: it writes
 * `marker-<name>` into `ACADUS_SHOT_DIR` and waits for `ack-<name>`, which the driver writes after the
 * screenshot was taken.
 */
const DIR = process.env['ACADUS_SHOT_DIR'] ?? '';

/** Notes how far the scenario got, so the driver can say where it stopped when it times out. */
async function step(text: string): Promise<void> {
  await appendFile(path.join(DIR, 'steps.log'), `${new Date().toISOString()} ${text}\n`);
}

async function shot(name: string): Promise<void> {
  await step(`shot ${name}`);
  // The editor needs a moment to paint decorations, lenses and hints after the last change.
  await sleep(1200);
  await writeFile(path.join(DIR, `marker-${name}`), 'ready');
  const ack = path.join(DIR, `ack-${name}`);
  for (let i = 0; i < 400; i += 1) {
    try {
      await readFile(ack);
      return;
    } catch {
      await sleep(100);
    }
  }
  throw new Error(`The driver did not acknowledge ${name}`);
}

export async function run(): Promise<void> {
  const extension = getExtension();
  await step('waiting for the extension');
  await waitFor(() => extension.isActive, 60_000);
  await step('extension active');
  await extension.exports.shell.workspaces.ready;
  await step('workspace ready');
  const window = new RecordingWindow();
  window.answer = (request) => (request.modal ? request.buttons[0]?.title : undefined);
  extension.exports.shell.platform.window.substitute(window);
  // Regenerating proposes rewrites, which open in the review editor; nobody clicks Apply in this window.
  acceptEveryReview(extension);

  const root = vscode.workspace.workspaceFolders?.[0]?.uri;
  if (!root) throw new Error('no folder');
  const document = await vscode.workspace.openTextDocument(
    vscode.Uri.joinPath(root, 'paper', 'main.tex'),
  );
  const editor = await vscode.window.showTextDocument(document);
  await sleep(4000);
  await step('regenerating');
  await vscode.commands.executeCommand('acadus.regenerateAllStale');
  await step('regenerated');
  await sleep(2500);
  // Stale: the EDA script changed after its results were produced.
  const eda = path.join(root.fsPath, 'scripts', 'eda.py');
  await appendFile(eda, '\n# a change after the run\n');
  await step('edited eda.py, waiting for stale diagnostics');
  await waitFor(
    () => vscode.languages.getDiagnostics(document.uri).some((d) => d.source === 'Acadus'),
    30_000,
  );

  await vscode.commands.executeCommand('workbench.action.closeSidebar');
  await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
  await vscode.commands.executeCommand('workbench.action.closePanel');
  await vscode.commands.executeCommand('notifications.clearAll');
  const text = document.getText();
  const staleOffset = text.indexOf('\\acadusvalue{eda_n_samples}');
  const stalePosition = document.positionAt(staleOffset + 8);
  const showFrom = (line: number): void => {
    editor.revealRange(new vscode.Range(line, 0, line, 0), vscode.TextEditorRevealType.AtTop);
  };

  // Gutter markers, code lenses, inlay hints, tint and squiggles: fresh values above, stale ones below.
  editor.selection = new vscode.Selection(0, 0, 0, 0);
  showFrom(59);
  await shot('manuscript');

  // The same file with the Problems panel.
  await vscode.commands.executeCommand('workbench.actions.view.problems');
  await sleep(500);
  await vscode.window.showTextDocument(document, { preserveFocus: false });
  showFrom(73);
  await shot('problems');
  await vscode.commands.executeCommand('workbench.action.closePanel');

  // Hover on a stale value: the reason, the provenance and the actions.
  showFrom(70);
  editor.selection = new vscode.Selection(stalePosition, stalePosition);
  await vscode.commands.executeCommand('editor.action.showHover');
  await shot('hover-stale');
  await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');

  // Hover on a fresh value.
  const freshOffset = text.indexOf('\\acadusvalue{acc}');
  const freshPosition = document.positionAt(freshOffset + 8);
  showFrom(document.positionAt(freshOffset).line - 8);
  editor.selection = new vscode.Selection(freshPosition, freshPosition);
  await vscode.commands.executeCommand('editor.action.showHover');
  await shot('hover-fresh');

  await writeFile(path.join(DIR, 'marker-done'), 'done');
}
