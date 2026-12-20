import * as vscode from 'vscode';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { boot, say, waitFor, sleep } from './common';

export async function run(): Promise<void> {
  const { shell, window } = await boot();
  const workspace = shell.workspaces.list()[0]!;
  const settings = workspace.platform.settings;
  await settings.update('acadus.runner.kind', 'built-in', 'workspace');
  await settings.update('acadus.latex.pdfSync', 'off', 'workspace');
  await writeFile(path.join(workspace.root, 'scripts', 'eda.py'), 'import sys\nsys.stderr.write("boom from the probe\\n")\nsys.exit(3)\n');
  window.answer = (request) => (request.buttons.some((b) => b.title === 'Open stderr') ? 'Open stderr' : undefined);
  window.messages.length = 0;
  await vscode.commands.executeCommand('acadus.regenerateAllStale');
  await waitFor(() => window.messages.some((m) => /failed \(exit 3\)/.test(m.message)), 60_000).catch(() => undefined);
  const m = window.messages.find((x) => /failed \(exit 3\)/.test(x.message));
  say('ACT-84', m !== undefined, `${m?.severity}: ${m?.message.replace(/\n/g, ' | ')} buttons ${JSON.stringify(m?.buttons.map((b) => b.title))}`);
  await sleep(1500);
  say('ACT-84', /\.(err|stderr|txt|log)$|stderr/.test(vscode.window.activeTextEditor?.document.uri.fsPath ?? ''), `Open stderr opened ${vscode.window.activeTextEditor?.document.uri.fsPath} with text "${vscode.window.activeTextEditor?.document.getText().trim().slice(0, 60)}"`);
  say('ACT-84', 'info', `all messages: ${JSON.stringify(window.texts())}`);
  // timeout case
  await writeFile(path.join(workspace.root, 'scripts', 'eda.py'), 'import time\ntime.sleep(30)\n');
  await settings.update('acadus.execution.timeoutSeconds', 2, 'workspace').catch((e) => say('ACT-84', 'info', `timeout setting: ${String(e)}`));
  window.messages.length = 0;
  await vscode.commands.executeCommand('acadus.regenerateAllStale');
  await waitFor(() => window.messages.some((x) => /timed out/.test(x.message)), 60_000).catch(() => undefined);
  const t = window.messages.find((x) => /timed out/.test(x.message));
  say('ACT-84', t !== undefined, `timeout: ${t?.severity}: ${t?.message.replace(/\n/g, ' | ')}`);
  say('DONE', 'info', 'runFailure');
}
