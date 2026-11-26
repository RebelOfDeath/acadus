import { writeFile } from 'node:fs/promises';
import * as vscode from 'vscode';
import { getExtension, sleep, waitFor } from '../../../../packages/extension/test/suite/util';

/** Writes the default keybindings of this VS Code (extensions included) to $ACADUS_DUMP. */
export async function run(): Promise<void> {
  const ext = getExtension();
  await ext.activate();
  await waitFor(() => ext.isActive, 30_000);
  await vscode.commands.executeCommand('workbench.action.openDefaultKeybindingsFile');
  await sleep(2000);
  await writeFile(process.env['ACADUS_DUMP']!, vscode.window.activeTextEditor?.document.getText() ?? '');
  console.log('PROBE dumped');
}
