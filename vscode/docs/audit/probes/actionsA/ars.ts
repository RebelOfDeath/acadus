import * as vscode from 'vscode';
import { AgentEngineRegistryKey } from '@acadus/core';
import { FakeAgentEngine } from '@acadus/core/testing';
import { RecordingWindow, getExtension, sleep, waitFor } from '../../../../packages/extension/test/suite/util';

export async function run(): Promise<void> {
  const ext = getExtension();
  await waitFor(() => ext.isActive, 30_000);
  const shell = ext.exports.shell;
  await shell.workspaces.ready;
  const ws = shell.workspaces.list()[0]!;
  const win = new RecordingWindow();
  shell.platform.window.substitute(win);
  const engine = new FakeAgentEngine();
  ws.get(AgentEngineRegistryKey).register(engine);
  engine.reply(JSON.stringify({ version: 1, checked: 12, unresolved: [{ key: 'a2020', reason: 'no match' }, { key: 'b2021', reason: 'no DOI' }], warnings: ['one warning'] }));
  void vscode.commands.executeCommand('acadus.checkCitations');
  await waitFor(() => engine.submitted.length > 0, 20_000).catch(() => undefined);
  const job = engine.lastJob;
  console.log(`PROBE ACT-09 job role=${job?.role} profile=${job?.permissions.profile} prompt=${JSON.stringify(job?.prompt.slice(0, 80))} progress=${win.progress.map((p) => p.title).join(';')}`);
  await sleep(1500);
  console.log('PROBE ACT-09 done');
}
