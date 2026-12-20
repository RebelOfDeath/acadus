import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import * as vscode from 'vscode';
import { ProjectScaffolderKey } from '@acadus/core';
import { RecordingWindow, getExtension, sleep, waitFor } from '../../../../packages/extension/test/suite/util';

const out = (id: string, text: string): void => console.log(`PROBE ${id} ${text}`);
const tabs = (): string[] =>
  vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((t) => `${t.label}|${(t.input as { viewType?: string }).viewType ?? ''}`));
async function listAll(dir: string, base = dir): Promise<string[]> {
  const found: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name === '.git') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) found.push(...(await listAll(p, base)));
    else found.push(path.relative(base, p));
  }
  return found.sort();
}

/** Empty folder: Initialize opens its form; the scaffold behind it; then the default keybindings of this VS Code. */
export async function run(): Promise<void> {
  const ext = getExtension();
  const folder = vscode.workspace.workspaceFolders![0]!;
  const root = folder.uri.fsPath;
  const win = new RecordingWindow();
  win.answer = (r) => (r.modal ? r.buttons[0]?.title : undefined);
  // the extension activates on the command
  const pending = vscode.commands.executeCommand('acadus.initializeProject');
  await waitFor(() => tabs().some((t) => t.includes('acadus.form')), 30_000).catch(() => undefined);
  out('ACT-01', `empty folder: active=${ext.isActive} form tab=${tabs().filter((t) => t.includes('form')).join(',')}`);
  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  await pending;
  out('ACT-01', `after cancel files=${JSON.stringify(await listAll(root))}`);
  const shell = ext.exports.shell;
  shell.platform.window.substitute(win);
  const ws = await shell.workspaces.ensure(folder);
  const scaffolder = ws.get(ProjectScaffolderKey);
  const report = await scaffolder.initializeProject({ manuscriptRoot: 'paper', template: undefined as never, createExampleProducer: true, initGitIfAbsent: true, appendRequirements: true, gitignoreArtifacts: true } as never).catch((e: Error) => ({ error: e.message }) as never);
  out('ACT-01', `scaffold1=${JSON.stringify(report).slice(0, 400)}`);
  out('ACT-01', `files=${JSON.stringify(await listAll(root))}`);
  const before = await readFile(path.join(root, '.acadus', 'manifest.yaml'), 'utf8').catch(() => 'MISSING');
  const report2 = await scaffolder.initializeProject({ manuscriptRoot: 'paper', createExampleProducer: true, initGitIfAbsent: true, appendRequirements: true, gitignoreArtifacts: true } as never).catch((e: Error) => ({ error: e.message }) as never);
  out('ACT-01', `scaffold2 created=${(report2 as { created?: string[] }).created?.length} skipped=${(report2 as { skipped?: string[] }).skipped?.length} manifestSame=${before === (await readFile(path.join(root, '.acadus', 'manifest.yaml'), 'utf8').catch(() => 'MISSING'))}`);
  out('ACT-01', `claude skill dir=${await stat(path.join(root, '.claude', 'skills', 'acadus')).then(() => 'yes', () => 'no')} CLAUDE.md=${(await readFile(path.join(root, 'CLAUDE.md'), 'utf8').catch(() => '')).includes('acadus') ? 'has acadus' : 'none'}`);

  // Default keybindings of this VS Code with all extensions (the Acadus ones included)
  await vscode.commands.executeCommand('workbench.action.openDefaultKeybindingsFile');
  await sleep(1500);
  const text = vscode.window.activeTextEditor?.document.getText() ?? '';
  out('KEYS', `default keybindings file length=${text.length}`);
  const entries = text.split('\n').filter((l) => /"key"/.test(l));
  // crude: print blocks around wanted keys
  const blocks = text.split(/\n\s*\/\/ \{|\n\s*\{/).slice(1);
  const want = ['cmd+i', 'cmd+u', 'cmd+shift+b', 'ctrl+alt+shift+r', 'cmd+alt+shift+r', 'cmd+alt+shift+b', 'ctrl+i', 'ctrl+u', 'ctrl+shift+b'];
  for (const k of want) {
    const hits = blocks.filter((b) => new RegExp(`"key":\\s*"${k.replace(/\+/g, '\\+')}"`).test(b));
    for (const h of hits) out('KEYS', `${k}: ${h.replace(/\s+/g, ' ').slice(0, 260)}`);
  }
  void entries;
}
