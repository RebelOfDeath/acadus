// Probe: a command connection whose prefix works (env PATH=<fake dir>), fake acadus-kb. KB-02, KB-13, KB-15, KB-24.
import * as vscode from 'vscode';
import { mkdtemp } from 'node:fs/promises';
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
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kbaudit-cmd-'));
  const fake = await FakeAcadusKb.create(dir, { version: '2.0.0' });
  const cfg = vscode.workspace.getConfiguration('acadus.knowledgeBase', vscode.Uri.file(ws.root));
  await cfg.update('connection', 'command', vscode.ConfigurationTarget.Workspace);
  await cfg.update('command', `env "PATH=${dir}:/opt/homebrew/bin:/usr/bin:/bin"`, vscode.ConfigurationTarget.Workspace);
  await cfg.update('remoteRoot', '/kb root', vscode.ConfigurationTarget.Workspace);
  await sleep(600);
  const conn = kb.connection();
  out('KB-02 prefix', JSON.stringify(conn.commandPrefix), 'describe', (await kb.status()).location, 'present', await kb.isPresent());
  const tool = await kb.tool();
  out('tool version', tool.version, tool.executable);
  window.messages.length = 0;
  await vscode.commands.executeCommand('acadus.knowledgeBase.connectAgents');
  out('KB-13 ->', JSON.stringify(window.texts()));
  const r = await kb.probe();
  out('KB-24 probe ok', r.ok, 'calls', JSON.stringify((await fake.calls()).map((c) => c.join(' '))));
  try { await kb.planAdd([path.join(ws.root, 'README.md')]); } catch (e) { out('KB-15 local file refused ->', (e as Error).message); }
  window.messages.length = 0;
  await vscode.commands.executeCommand('acadus.knowledgeBase.setUp');
  out('KB-25 on command connection', JSON.stringify(window.texts()));
  restore.dispose();
}
