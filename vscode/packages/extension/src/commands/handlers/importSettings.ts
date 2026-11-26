import type { AcadusShell } from '../../shell/AcadusShell';
import { notAvailableMessage } from '../CommandRegistry';

/** Placeholder: replaced by the PyCharm settings import (decision L2). */
export const importSettingsHandlers = {
  'acadus.importPyCharmSettings': async (shell: AcadusShell): Promise<void> => {
    await shell.platform.prompts.notify({
      level: 'info',
      message: notAvailableMessage('Acadus: Import Settings from PyCharm'),
    });
  },
};
