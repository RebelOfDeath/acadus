/* eslint-disable */
// Activates the extension and waits until /tmp/auditB/stop exists, so a Playwright script can drive the window.
import { existsSync } from 'node:fs';
import * as vscode from 'vscode';
export async function run(): Promise<void> {
  const ext = vscode.extensions.getExtension('JetBrains-Research.acadus')!;
  await ext.activate();
  await (ext.exports as any).shell.workspaces.ready;
  for (let i = 0; i < 600 && !existsSync('/tmp/auditB/stop'); i += 1) await new Promise((r) => setTimeout(r, 500));
}
