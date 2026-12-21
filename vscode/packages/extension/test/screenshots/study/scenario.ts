import { appendFile, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { CancellationTokenSource } from '@acadus/core';
import type { CancellationToken } from '@acadus/core';
import type {
  DiffText,
  InputRequest,
  MessageRequest,
  ProgressReport,
  ProgressRequest,
  QuickPickRequest,
  WindowPort,
} from '../../../src/platform/WindowPort';
import { getExtension, sleep, waitFor } from '../../suite/util';

/**
 * The scenario behind the UX study screenshots (`study.mjs`). It walks through the views and flows a
 * person meets, asks the driver for a screenshot at each step (`marker-<name>`, then waits for
 * `ack-<name>`), and logs every message, quick pick, input and progress request the extension makes to
 * `messages.jsonl`, so the study can count notifications. Non-modal messages are shown for real, so they
 * appear in the screenshots; modal ones are logged and answered with their first button.
 *
 * `ACADUS_STUDY` picks the walk: `iris` (the example project), `empty` (a folder with no project) or
 * `missing` (the example with acadus-exp and LaTeX missing) or `overview` (the Overview alone).
 */
const DIR = process.env['ACADUS_SHOT_DIR'] ?? '';
const MODE = process.env['ACADUS_STUDY'] ?? 'iris';

async function log(kind: string, payload: unknown): Promise<void> {
  await appendFile(path.join(DIR, 'messages.jsonl'), JSON.stringify({ kind, payload }) + '\n');
}

async function shot(name: string, settle = 1500): Promise<void> {
  await sleep(settle);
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

class StudyWindow implements WindowPort {
  showMessage(request: MessageRequest): Promise<string | undefined> {
    void log('message', request);
    if (request.modal) return Promise.resolve(request.buttons[0]?.title);
    const show =
      request.severity === 'error'
        ? vscode.window.showErrorMessage
        : request.severity === 'warning'
          ? vscode.window.showWarningMessage
          : vscode.window.showInformationMessage;
    // The real answer: a toast stays open until it is answered or closed, as in the shipped extension.
    return Promise.resolve(show(request.message, ...request.buttons.map((b) => b.title)));
  }
  showQuickPick(request: QuickPickRequest): Promise<readonly number[] | undefined> {
    void log('quickPick', request);
    return Promise.resolve(undefined);
  }
  showInput(request: InputRequest): Promise<string | undefined> {
    void log('input', { ...request, validate: undefined });
    return Promise.resolve(undefined);
  }
  withProgress<T>(
    request: ProgressRequest,
    work: (report: (value: ProgressReport) => void, token: CancellationToken) => Promise<T>,
  ): Promise<T> {
    void log('progress', request);
    return work(() => undefined, new CancellationTokenSource().token);
  }
  showDiff(title: string, _original: DiffText, _proposed: DiffText): Promise<void> {
    void log('diff', { title });
    return Promise.resolve();
  }
  log(): void {}
}

const cmd = (command: string, ...args: unknown[]): Thenable<unknown> =>
  vscode.commands.executeCommand(command, ...args);

async function safely(name: string, step: () => Promise<void>): Promise<void> {
  try {
    await step();
  } catch (error) {
    await log('error', { step: name, message: String(error) });
  }
}

async function focus(view: string): Promise<void> {
  await cmd('workbench.view.extension.acadus');
  await cmd(`${view}.focus`);
}

async function iris(): Promise<void> {
  const extension = getExtension();
  await waitFor(() => extension.isActive, 60_000);
  await extension.exports.shell.workspaces.ready;
  extension.exports.shell.platform.window.substitute(new StudyWindow());
  const root = vscode.workspace.workspaceFolders?.[0]?.uri;
  if (!root) throw new Error('no folder');

  await sleep(3000);
  await shot('first-open');
  await cmd('workbench.view.extension.acadus');
  await shot('sidebar-first');

  // Regenerating proposes a rewrite, which opens in the review editor and waits for a decision.
  void cmd('acadus.regenerateAllStale');
  await sleep(8000);
  await shot('rewrite-review');
  for (let i = 0; i < 8; i += 1) {
    await cmd('acadus.review.acceptHunk').then(undefined, () => undefined);
    await sleep(250);
  }
  await cmd('acadus.review.apply').then(undefined, () => undefined);
  await sleep(3000);
  await cmd('workbench.action.closeAllEditors');
  await shot('after-regenerate');
  await cmd('notifications.clearAll');

  const eda = path.join(root.fsPath, 'scripts', 'eda.py');
  await appendFile(eda, '\n# a change after the run\n');
  await sleep(3000);
  await focus('acadus.overview');
  await shot('overview-stale');

  await focus('acadus.provenance');
  await cmd('list.expandAll').then(undefined, () => undefined);
  await shot('provenance');
  await focus('acadus.issues');
  await shot('issues');
  await focus('acadus.runs');
  await shot('runs');
  await focus('acadus.experiments');
  await shot('experiments');
  await focus('acadus.zotero');
  await shot('zotero');

  const document = await vscode.workspace.openTextDocument(
    vscode.Uri.joinPath(root, 'paper', 'main.tex'),
  );
  const editor = await vscode.window.showTextDocument(document);
  const offset = document.getText().indexOf('\\acadusvalue{eda_n_samples}');
  const line = document.positionAt(offset).line;
  editor.revealRange(new vscode.Range(line - 4, 0, line - 4, 0), vscode.TextEditorRevealType.AtTop);
  await focus('acadus.overview');
  await shot('tex-editor', 2500);

  await cmd('notifications.showList');
  await shot('notification-center');
  await cmd('notifications.hideList');

  await safely('settings', async () => {
    await cmd('acadus.openSettings');
  });
  await shot('settings');
  await cmd('workbench.action.closeAllEditors');

  await safely('walkthrough', async () => {
    await cmd('acadus.getStarted');
  });
  await shot('walkthrough');
  await cmd('workbench.action.closeAllEditors');

  await safely('kb', async () => {
    await cmd('acadus.knowledgeBase.open');
  });
  await shot('knowledge-base', 5000);
  await cmd('workbench.action.closeAllEditors');

  await safely('trajectory', async () => {
    await cmd('acadus.trajectory.show');
  });
  await shot('trajectory', 3000);
  await cmd('workbench.action.closeAllEditors');

  void cmd('acadus.compile');
  await sleep(8000);
  await shot('compile');
  await safely('pdf', async () => {
    await cmd('acadus.openPdfPreview');
  });
  await shot('pdf', 4000);
  await cmd('workbench.action.closeAllEditors');
  await cmd('notifications.clearAll');

  // A failing producer.
  await writeFile(
    path.join(root.fsPath, 'scripts', 'train.py'),
    'import sys\nprint("loading data")\nraise SystemExit("could not read data/iris.csv")\n',
  );
  void cmd('acadus.regenerateAllStale');
  await sleep(6000);
  await shot('run-failed');
  await focus('acadus.runs');
  await shot('runs-failed');
  await focus('acadus.issues');
  await shot('issues-failed');

  await safely('overleaf', async () => {
    await cmd('acadus.connectOverleaf');
  });
  await shot('overleaf-connect');
  await cmd('workbench.action.closeQuickOpen');

  await safely('palette', async () => {
    await cmd('workbench.action.quickOpen', '>Acadus: ');
  });
  await shot('command-palette');
  await cmd('workbench.action.closeQuickOpen');
}

async function missing(): Promise<void> {
  const extension = getExtension();
  await waitFor(() => extension.isActive, 60_000);
  await extension.exports.shell.workspaces.ready;
  extension.exports.shell.platform.window.substitute(new StudyWindow());
  await sleep(4000);
  await cmd('workbench.view.extension.acadus');
  await shot('missing-first-open');
  void cmd('acadus.regenerateAllStale');
  await sleep(5000);
  await shot('missing-exp');
  await cmd('notifications.clearAll');
  void cmd('acadus.compile');
  await sleep(5000);
  await shot('missing-latex');
  await focus('acadus.overview');
  await shot('missing-overview');
}

/** The Overview alone in the sidebar (the other views hidden), for the light, dark and high contrast themes. */
async function overview(): Promise<void> {
  const extension = getExtension();
  await waitFor(() => extension.isActive, 60_000);
  await extension.exports.shell.workspaces.ready;
  extension.exports.shell.platform.window.substitute(new StudyWindow());
  await sleep(3000);
  await focus('acadus.overview');
  for (const view of ['provenance', 'issues', 'runs', 'experiments', 'zotero']) {
    await cmd(`acadus.${view}.removeView`).then(undefined, () => undefined);
  }
  await cmd('notifications.clearAll');
  await shot('overview-only', 2500);
}

async function empty(): Promise<void> {
  await sleep(3000);
  await cmd('workbench.view.extension.acadus');
  await shot('empty-sidebar');
  await safely('walkthrough', async () => {
    await cmd('workbench.action.openWalkthrough', 'acadus.acadus#acadus.getStarted', false);
  });
  await shot('empty-walkthrough');
  await cmd('workbench.action.closeAllEditors');
  await safely('initialize', async () => {
    void cmd('acadus.initializeProject');
    await sleep(4000);
  });
  await shot('empty-initialize');
}

export async function run(): Promise<void> {
  try {
    if (MODE === 'empty') await empty();
    else if (MODE === 'overview') await overview();
    else if (MODE === 'missing') await missing();
    else await iris();
  } catch (error) {
    await log('error', { step: 'scenario', message: String(error) });
  }
  await writeFile(path.join(DIR, 'marker-done'), 'done');
}
