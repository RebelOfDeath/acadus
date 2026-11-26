import * as vscode from 'vscode';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AiRewriteServiceKey, SecretKeys } from '@acadus/core';
import { boot, say, sleep, waitFor } from './common';

export async function run(): Promise<void> {
  const { shell, window } = await boot();
  const workspace = shell.workspaces.list()[0]!;
  const root = workspace.root;
  const settings = workspace.platform.settings;
  const msg = (re: RegExp) => window.messages.find((m) => re.test(m.message));

  // ---- ACT-86: the AI backend answers 500, so the rewrite degrades to substitution
  const server = createServer((_req, res) => {
    res.writeHead(500);
    res.end('{}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await settings.update('acadus.ai.http.baseUrl', base, 'user');
  await settings.update('acadus.ai.http.model', 'fake', 'user');
  await shell.platform.secrets.set(SecretKeys.aiApiKey, 'sk-fake');
  window.messages.length = 0;
  const out = await workspace.get(AiRewriteServiceKey).proposeRewrite({
    sentence: 'Accuracy is 0.91.',
    oldValue: '0.91',
    newValue: '0.95',
    isLaTeX: false,
  });
  await sleep(500);
  const degraded = msg(/degraded/);
  say('ACT-86', degraded !== undefined, `substituted text "${out}"; notice ${JSON.stringify(degraded)}`);
  say('ACT-86', degraded?.buttons.some((b) => b.title === 'Open Acadus Settings') === true, `Open Acadus Settings button present: ${degraded?.buttons.some((b) => b.title === 'Open Acadus Settings')}`);
  await shell.platform.secrets.set(SecretKeys.aiApiKey, '');
  server.close();

  // ---- ACT-85: graph problems
  const manifestPath = path.join(root, '.acadus', 'manifest.yaml');
  const original = await readFile(manifestPath, 'utf8');
  window.answer = (request) => (/Open manifest/.test(request.buttons[0]?.title ?? '') ? request.buttons[0]!.title : undefined);
  window.messages.length = 0;
  await writeFile(manifestPath, original + '\n  - id: broken\n    artifacts: []\n');
  try {
    await waitFor(() => msg(/found \d+ problem/) !== undefined, 20_000);
    const m = msg(/found \d+ problem/)!;
    say('ACT-85', true, `${m.severity}: ${m.message} buttons ${JSON.stringify(m.buttons.map((b) => b.title))}`);
    await waitFor(() => vscode.window.activeTextEditor?.document.uri.fsPath === manifestPath, 10_000).then(
      () => say('ACT-85', true, 'button opened .acadus/manifest.yaml'),
      () => say('ACT-85', false, `active editor ${vscode.window.activeTextEditor?.document.uri.fsPath}`),
    );
  } catch (e) {
    say('ACT-85', false, `no problems notice: ${String(e)}; messages ${JSON.stringify(window.texts())}`);
  }
  await writeFile(manifestPath, original);
  await sleep(2500);

  // ---- ACT-92: PDF out of date (mode notify), then Always compile automatically
  await settings.update('acadus.latex.pdfSync', 'notify', 'workspace');
  const main = path.join(root, 'paper', 'main.tex');
  const mainText = await readFile(main, 'utf8');
  window.answer = (request) => (/out of date/.test(request.message) ? 'Always compile automatically' : undefined);
  window.messages.length = 0;
  await writeFile(main, mainText + '\n% touched by the audit probe\n');
  try {
    await waitFor(() => msg(/out of date/) !== undefined, 20_000);
    const m = msg(/out of date/)!;
    say('ACT-92', true, `${m.severity}: ${m.message.replace(/\n/g, ' | ')} buttons ${JSON.stringify(m.buttons.map((b) => b.title))}`);
    await waitFor(() => settings.get('acadus.latex.pdfSync') === 'auto', 10_000);
    say('ACT-92', true, `pdfSync is now ${settings.get('acadus.latex.pdfSync')}`);
    await waitFor(() => msg(/^LaTeX compil/) !== undefined, 180_000);
    say('ACT-92', true, `compile ran after the click: ${msg(/^LaTeX compil/)!.message.replace(/\n/g, ' | ')}`);
  } catch (e) {
    say('ACT-92', false, `${String(e)}; messages ${JSON.stringify(window.texts())}`);
  }

  // ---- ACT-93: failure with Show log
  await settings.update('acadus.latex.pdfSync', 'off', 'workspace');
  await writeFile(main, '\\documentclass{article}\n\\begin{document}\n\\undefinedcommandxyz\n\\end{document}\n');
  window.answer = (request) => (/^LaTeX compil/.test(request.message) && request.buttons.some((b) => b.title === 'Show log') ? 'Show log' : undefined);
  window.messages.length = 0;
  await vscode.commands.executeCommand('acadus.compile');
  try {
    await waitFor(() => msg(/^LaTeX compil/) !== undefined, 120_000);
    const m = msg(/^LaTeX compil/)!;
    say('ACT-93', true, `${m.severity}: ${m.message.replace(/\n/g, ' | ')} buttons ${JSON.stringify(m.buttons.map((b) => b.title))}`);
    await sleep(1500);
    say('ACT-93', vscode.window.activeTextEditor?.document.uri.fsPath.endsWith('.log') === true, `Show log opened ${vscode.window.activeTextEditor?.document.uri.fsPath}`);
  } catch (e) {
    say('ACT-93', false, `${String(e)}; ${JSON.stringify(window.texts())}`);
  }
  await writeFile(main, mainText);
  say('DONE', 'info', 'notices');
}
