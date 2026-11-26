// Probe: fake acadus-kb on a temp copy of iris-classification without its literature/ folder.
// Checks the commands that the integration tests do not: KB-08 exclusions, KB-13, KB-26, KB-27, KB-28, KB-33, KB-37.
import * as vscode from 'vscode';
import { mkdtemp, readFile, writeFile, access } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FakeAcadusKb } from '@acadus/core/testing';
import { KnowledgeBaseServiceKey } from '@acadus/core';
import { RecordingWindow } from '../../../../packages/extension/test/suite/util';

const out = (...a: unknown[]) => console.log('PROBE', ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function run(): Promise<void> {
  const ext = vscode.extensions.getExtension('JetBrains-Research.acadus')!;
  await ext.activate();
  const shell = (ext.exports as any).shell;
  await shell.workspaces.ready;
  const ws = shell.workspaces.list()[0];
  const kb = ws.get(KnowledgeBaseServiceKey);
  const window = new RecordingWindow();
  const restore = shell.platform.window.substitute(window);
  const cfg = vscode.workspace.getConfiguration('acadus.knowledgeBase', vscode.Uri.file(ws.root));
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kbaudit-fake-'));
  const fake = await FakeAcadusKb.create(dir, { version: '2.0.0' });
  const texts = () => window.texts();
  const reset = () => { window.messages.length = 0; };

  // KB-26: a missing executable.
  await cfg.update('executablePath', '/nonexistent/acadus-kb', vscode.ConfigurationTarget.Workspace);
  await sleep(300);
  reset();
  window.answer = (r) => (r.modal ? 'Copy Install Command' : undefined);
  await vscode.commands.executeCommand('acadus.knowledgeBase.setUp');
  out('KB-26 messages', JSON.stringify(window.messages.map((m) => ({ modal: m.modal, m: m.message, d: m.detail, b: m.buttons?.map((b) => b.title) }))));
  out('KB-26 clipboard', JSON.stringify(await vscode.env.clipboard.readText()));

  await cfg.update('executablePath', fake.executable, vscode.ConfigurationTarget.Workspace);
  await sleep(300);

  // KB-08: after create, does the workspace exclude .acadus-kb from search and watching?
  reset();
  window.answer = () => undefined;
  await vscode.commands.executeCommand('acadus.knowledgeBase.setUp');
  out('KB-25 picks', JSON.stringify(window.picks.map((p) => ({ title: p.title, entries: p.entries.map((e: any) => e.label) }))));
  out('KB-25 notices', JSON.stringify(texts()));
  await sleep(500);
  const settingsText = await readFile(path.join(ws.root, '.vscode', 'settings.json'), 'utf8').catch(() => '(none)');
  out('KB-08 .vscode/settings.json', JSON.stringify(settingsText));
  const search = vscode.workspace.getConfiguration('search', vscode.Uri.file(ws.root)).get<Record<string, boolean>>('exclude') ?? {};
  const watch = vscode.workspace.getConfiguration('files', vscode.Uri.file(ws.root)).get<Record<string, boolean>>('watcherExclude') ?? {};
  out('KB-08 search.exclude has .acadus-kb:', Object.keys(search).filter((k) => k.includes('acadus-kb')).join(',') || 'no', ' watcherExclude:', Object.keys(watch).filter((k) => k.includes('acadus-kb')).join(',') || 'no');
  out('KB-25 literature/acadus-kb.toml exists', await access(path.join(ws.root, 'literature', 'acadus-kb.toml')).then(() => true, () => false));
  const claudeMd = await readFile(path.join(ws.root, 'CLAUDE.md'), 'utf8');
  out('KB-11 section count', claudeMd.split('## Literature knowledge base').length - 1);
  reset();
  await vscode.commands.executeCommand('acadus.knowledgeBase.connectAgents');
  const claudeMd2 = await readFile(path.join(ws.root, 'CLAUDE.md'), 'utf8');
  out('KB-10 after second connect, section count', claudeMd2.split('## Literature knowledge base').length - 1);

  // KB-28 none subscribed
  reset();
  await vscode.commands.executeCommand('acadus.knowledgeBase.openHosted');
  out('KB-28 none', JSON.stringify(texts()));

  // KB-27/13/37: command connection without a prefix, then with one.
  await cfg.update('connection', 'command', vscode.ConfigurationTarget.Workspace);
  await sleep(500);
  reset();
  await vscode.commands.executeCommand('acadus.knowledgeBase.open');
  out('KB-37 command connection, no prefix: open ->', JSON.stringify(texts()), 'present?', await kb.isPresent());
  await cfg.update('command', 'ssh lab', vscode.ConfigurationTarget.Workspace);
  await sleep(500);
  reset();
  await vscode.commands.executeCommand('acadus.knowledgeBase.open');
  out('KB-27 command connection open ->', JSON.stringify(texts()));
  reset();
  await vscode.commands.executeCommand('acadus.knowledgeBase.connectAgents');
  out('KB-13 connect agents ->', JSON.stringify(texts()));

  // KB-37: server connection with an http remote address and no slug.
  await cfg.update('connection', 'server', vscode.ConfigurationTarget.Workspace);
  await cfg.update('serverUrl', 'http://kb.example.org', vscode.ConfigurationTarget.Workspace);
  await sleep(500);
  const status = await kb.status();
  out('KB-37 server http no slug: present', status.present, 'serverUrl', kb.serverUrl(), 'location', status.location);
  reset();
  await vscode.commands.executeCommand('acadus.knowledgeBase.connectAgents');
  out('KB-37 connectAgents ->', JSON.stringify(texts()));
  await cfg.update('serverSlug', 'hax', vscode.ConfigurationTarget.Workspace);
  await sleep(500);
  reset();
  await vscode.commands.executeCommand('acadus.knowledgeBase.connectAgents');
  out('KB-37 connectAgents with slug, http remote ->', JSON.stringify(texts()));
  reset();
  await vscode.commands.executeCommand('acadus.knowledgeBase.open');
  const rt = (shell as any)[Symbol.for('acadus.kb.runtime')];
  const tab = rt?.tabs.controllerFor(ws, kb.defaultHosted());
  await sleep(1500);
  out('KB-37 open hosted with http remote: tab state', JSON.stringify(tab?.tabState));
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');

  // KB-38: sign out when not signed in; manage subscriptions on a folder connection
  reset();
  await vscode.commands.executeCommand('acadus.knowledgeBase.signOut');
  out('KB-38 signOut none ->', JSON.stringify(texts()));

  // Budget zero: the setting is validated by VS Code only for display; what does the service read?
  await cfg.update('connection', undefined, vscode.ConfigurationTarget.Workspace);
  const bcfg = vscode.workspace.getConfiguration('acadus.knowledgeBase');
  try { await bcfg.update('budgetUsd', 0, vscode.ConfigurationTarget.Global); } catch (e) { out('KB-37 budget write refused', String(e)); }
  await sleep(300);
  out('KB-37 budget 0 reads as', kb.budget());
  await bcfg.update('budgetUsd', undefined, vscode.ConfigurationTarget.Global);

  restore.dispose();
}
