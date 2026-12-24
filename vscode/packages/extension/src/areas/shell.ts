import { handlers, lazyHandlers } from '../commands/CommandRegistry';
import { SHELL_HANDLERS } from '../commands/handlers/shellHandlers';
import type { AcadusShell } from '../shell/AcadusShell';
import type { Area } from '../shell/areas';

/** The shell's own commands and the flows that use only the core services (E1). */
export const area: Area = {
  features: [
    // The vscode-lm engine. Loaded after activation so the language model API is not touched at startup.
    (shell) => {
      let activation: { dispose(): void } | undefined;
      let disposed = false;
      void import('../lm').then(({ activateLmEngine }) => {
        if (disposed) return;
        activation = activateLmEngine(shell);
      });
      return {
        dispose: () => {
          disposed = true;
          activation?.dispose();
        },
      };
    },
  ],
  handlers: [
    handlers<AcadusShell>(SHELL_HANDLERS),
    lazyHandlers<AcadusShell>(['acadus.importPyCharmSettings'], async () => {
      const { importSettingsHandlers } = await import('../commands/handlers/importSettings');
      return importSettingsHandlers;
    }),
    lazyHandlers<AcadusShell>(
      [
        'acadus.regenerateAllStale',
        'acadus.regenerateElement',
        'acadus.propagateFromOutputs',
        'acadus.openRunLogs',
      ],
      async () => (await import('../run/handlers')).runHandlers,
    ),
    lazyHandlers<AcadusShell>(
      ['acadus.compile'],
      async () => (await import('../latex/handlers')).latexHandlers,
    ),
    lazyHandlers<AcadusShell>(
      ['acadus.checkCitations'],
      async () => (await import('../references/handlers')).referencesHandlers,
    ),
    lazyHandlers<AcadusShell>(
      ['acadus.checkBeforeSubmission'],
      async () => (await import('../submission/handlers')).submissionHandlers,
    ),
    lazyHandlers<AcadusShell>(
      ['acadus.connectOverleaf', 'acadus.pullFromOverleaf', 'acadus.pushToOverleaf'],
      async () => (await import('../overleaf/handlers')).overleafHandlers,
    ),
    lazyHandlers<AcadusShell>(
      ['acadus.installAcadusExp', 'acadus.detectAcadusExp'],
      async () => (await import('../exp/handlers')).expHandlers,
    ),
    lazyHandlers<AcadusShell>(
      [
        'acadus.latex.validateToolchain',
        'acadus.zotero.testConnection',
        'acadus.rewrite.testConnection',
        'acadus.agents.checkEngine',
      ],
      async () => (await import('../checks/handlers')).checkHandlers,
    ),
  ],
};
