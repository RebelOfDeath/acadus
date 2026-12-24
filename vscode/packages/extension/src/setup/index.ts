import * as vscode from 'vscode';
import type { AcadusShell } from '../shell/AcadusShell';

const COMMAND_IDS = ['acadus.setup', 'acadus.setup.experiments'] as const;

/** The commands of `contributions/setup.json`, which the shell's own registration loop does not cover. */
export function activateSetup(shell: AcadusShell): vscode.Disposable {
  return vscode.Disposable.from(
    ...COMMAND_IDS.map((id) =>
      vscode.commands.registerCommand(id, async (argument?: unknown) => {
        try {
          await shell.workspaces.ready;
          const { setupHandlers } = await import('./handlers');
          await setupHandlers[id](shell, argument);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          shell.log.error(`${id} failed: ${message}`);
          void vscode.window.showErrorMessage(message);
        }
      }),
    ),
  );
}
