import { LaTeXPdfSyncServiceKey } from '@acadus/core';
import { notAvailableMessage } from '../commands/CommandRegistry';
import { targetWorkspace } from '../commands/targets';
import type { AcadusShell } from '../shell/AcadusShell';

/**
 * Acadus: Compile Manuscript (decision L13, MAN-50). The compile runs under a cancellable progress
 * notification. Its result reaches the user through the compile reporter (notification and Problems panel),
 * which listens to every compile, so this handler only reports that none could start.
 */
async function compile(shell: AcadusShell, argument?: unknown): Promise<void> {
  const workspace = await targetWorkspace(shell, argument, { allowUntracked: true });
  if (!workspace) return;
  const sync = workspace.tryGet(LaTeXPdfSyncServiceKey);
  const { prompts } = shell.platform;
  if (!sync) {
    await prompts.notify({
      level: 'info',
      message: notAvailableMessage('Acadus: Compile Manuscript'),
    });
    return;
  }
  const run = await prompts.withProgress(
    { title: 'Compiling LaTeX manuscript', cancellable: true },
    (operation) => sync.compile(operation),
  );
  if (run.busy) {
    void prompts.notify({ level: 'info', message: 'A compile is already running.' });
  }
}

export const latexHandlers = {
  'acadus.compile': compile,
} as const;
