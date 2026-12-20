import type { AcadusShell } from '../../shell/AcadusShell';
import { runImport } from '../../import';
import { targetFolder } from '../targets';

/**
 * `Acadus: Import Settings from PyCharm` (decision L2). Works for a folder with or without a manifest: a
 * folder that was only ever opened in PyCharm has none until Initialize or the import of its files.
 */
export const importSettingsHandlers = {
  'acadus.importPyCharmSettings': async (shell: AcadusShell, argument?: unknown): Promise<void> => {
    const folder = await targetFolder(shell, argument);
    if (!folder) return;
    const workspace = await shell.workspaces.ensure(folder);
    await runImport(workspace, shell.platform.prompts, {
      openSettings: () => shell.commands.run('acadus.openSettings', []),
    });
  },
};
