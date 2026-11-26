import * as vscode from 'vscode';
import type { AcadusShell } from '../shell/AcadusShell';
import { KbContextKeys } from './contextKeys';
import { bindTabOpener } from './tabOpener';

export { offerDiscussion, discussNow } from './discuss';

/**
 * The knowledge base feature: the context keys that the `when` clauses of its commands read. The commands, the
 * tab and the trajectory panels load on first use through the handler table; nothing here reads a knowledge base
 * until a folder is tracked, and the first read happens after activation has finished.
 */
export function activateKnowledgeBase(shell: AcadusShell): vscode.Disposable {
  const keys = new KbContextKeys(shell);
  const opener = bindTabOpener(shell);
  const timer = setTimeout(() => keys.start(), 0);
  // Discuss Result is declared by `contributions/kb.json`, so the shell's own registration loop does not cover it.
  const discuss = vscode.commands.registerCommand(
    'acadus.discussResult',
    async (argument?: unknown) => {
      try {
        const { KB_HANDLERS } = await import('./handlers');
        await KB_HANDLERS['acadus.discussResult'](shell, argument);
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        shell.log.error(`acadus.discussResult failed: ${text}`);
        void vscode.window.showErrorMessage(`Discuss Result failed: ${text}`);
      }
    },
  );
  return new vscode.Disposable(() => {
    clearTimeout(timer);
    keys.dispose();
    discuss.dispose();
    opener.dispose();
  });
}
