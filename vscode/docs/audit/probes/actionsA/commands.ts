import * as vscode from 'vscode';

/** Lists every contributed command, whether the registry has a handler for it, and the context keys at start. */
export async function run(): Promise<void> {
  const ext = vscode.extensions.getExtension('JetBrains-Research.acadus')!;
  await ext.activate();
  const api = ext.exports as { shell: { commands: { isWired(id: string): boolean }; workspaces: { ready: Promise<void> } } };
  await api.shell.workspaces.ready;
  const contributed = (ext.packageJSON as { contributes: { commands: { command: string; title: string }[] } })
    .contributes.commands;
  const registered = new Set(await vscode.commands.getCommands(true));
  const unwired: string[] = [];
  for (const c of contributed) {
    const wired = api.shell.commands.isWired(c.command);
    const reg = registered.has(c.command);
    if (!wired || !reg) unwired.push(`${c.command} wired=${wired} registered=${reg}`);
  }
  console.log(`PROBE contributed=${contributed.length} unwired=${unwired.length}`);
  for (const u of unwired) console.log(`PROBE UNWIRED ${u}`);
}
