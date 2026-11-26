import * as vscode from 'vscode';
// Lists contributed commands that no area handles (they would say "not available in this build yet").
export async function run(): Promise<void> {
  const ext = vscode.extensions.getExtension('JetBrains-Research.acadus')!;
  await ext.activate();
  const shell = (ext.exports as any).shell;
  await shell.workspaces.ready;
  const contributed: { command: string; title: string }[] = ext.packageJSON.contributes.commands;
  const registered = new Set(await vscode.commands.getCommands(true));
  const unwired = contributed.filter((c) => !shell.commands.isWired(c.command));
  console.log('PROBE not registered with vscode at all:', contributed.filter((c) => !registered.has(c.command)).map((c) => c.command).join(', ') || 'none');
  console.log('PROBE contributed', contributed.length, 'unwired', unwired.length);
  for (const c of unwired) console.log('PROBE unwired', c.command, c.title);
}
