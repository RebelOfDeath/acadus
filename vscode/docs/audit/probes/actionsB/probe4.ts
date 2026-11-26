/* eslint-disable */
// Lists the contributed commands that no handler wires (they would answer "not available in this build yet").
import { appendFileSync } from 'node:fs';
import * as vscode from 'vscode';
export async function run(): Promise<void> {
  const ext = vscode.extensions.getExtension('JetBrains-Research.acadus')!;
  await ext.activate();
  const shell = (ext.exports as any).shell;
  await shell.workspaces.ready;
  const ids: string[] = (ext.packageJSON.contributes.commands as { command: string }[]).map((c) => c.command);
  const registered = new Set(await vscode.commands.getCommands(true));
  const unwired = ids.filter((id) => !shell.commands.isWired(id) && !registered.has(id));
  const noteOnly = ids.filter((id) => !shell.commands.isWired(id) && registered.has(id));
  appendFileSync('/tmp/auditB/probe-results.txt', `PROBE all ${ids.length} commands; not wired and not registered: ${unwired.join(',') || 'none'}; registered only outside the shell table: ${noteOnly.join(',') || 'none'}\n`);
}
