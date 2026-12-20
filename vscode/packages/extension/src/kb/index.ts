import * as vscode from 'vscode';
import type { AcadusShell } from '../shell/AcadusShell';
import { KbContextKeys } from './contextKeys';
import { KbSettingsReporter } from './settingsCheck';
import { KB_OWN_COMMAND_IDS } from './commandIds';
import { bindTabOpener } from './tabOpener';

export { offerDiscussion, discussNow } from './discuss';

/**
 * The knowledge base feature: the context keys that the `when` clauses of its commands read. The commands, the
 * tab and the trajectory panels load on first use through the handler table; nothing here reads a knowledge base
 * until a folder is tracked, and the first read happens after activation has finished.
 */
export function activateKnowledgeBase(shell: AcadusShell): vscode.Disposable {
  const reporter = new KbSettingsReporter();
  const keys = new KbContextKeys(shell, (workspace) => reporter.check(workspace));
  const opener = bindTabOpener(shell);
  const timer = setTimeout(() => keys.start(), 0);
  // These commands are declared by `contributions/kb.json`, so the shell's own registration loop does not cover them.
  const own = KB_OWN_COMMAND_IDS.map((id) =>
    vscode.commands.registerCommand(id, async (argument?: unknown) => {
      try {
        const { KB_HANDLERS } = await import('./handlers');
        return await (
          KB_HANDLERS as Record<string, (shell: AcadusShell, argument?: unknown) => unknown>
        )[id]?.(shell, argument);
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        shell.log.error(`${id} failed: ${text}`);
        void vscode.window.showErrorMessage(`${id} failed: ${text}`);
        return undefined;
      }
    }),
  );
  return new vscode.Disposable(() => {
    clearTimeout(timer);
    keys.dispose();
    for (const command of own) command.dispose();
    opener.dispose();
  });
}
