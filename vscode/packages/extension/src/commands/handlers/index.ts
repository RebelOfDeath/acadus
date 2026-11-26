import { type HandlerSource, handlers, lazyHandlers } from '../CommandRegistry';
import { IMPLEMENTATION_COMMAND_IDS, KB_COMMAND_IDS } from '../../kb/commandIds';
import type { AcadusShell } from '../../shell/AcadusShell';
import { SHELL_HANDLERS } from './shellHandlers';

type Source = HandlerSource<AcadusShell>;

/**
 * Every source of command handlers, in one list. `package.json` declares all commands already, so a
 * workstream adds its handlers here and nowhere else:
 *
 * ```ts
 * lazyHandlers(['acadus.regenerateAllStale', 'acadus.propagateFromOutputs'], () => import('../../run/handlers')),
 * ```
 *
 * The module exports a table `{ [commandId]: (shell, ...args) => unknown }`. It loads on the first call of
 * one of its commands. A command id that no source lists says "not available in this build yet". A test
 * fails when a source names an id that `package.json` does not declare, or when two sources claim one id.
 */
export const HANDLER_SOURCES: readonly Source[] = [
  handlers<AcadusShell>(SHELL_HANDLERS),
  // E5: the forms and the flows around them.
  lazyHandlers<AcadusShell>(
    [
      'acadus.initializeProject',
      'acadus.migrateTemplate',
      'acadus.registerProducer',
      'acadus.declareArtifact',
      'acadus.explainFreshness',
      'acadus.openSkillRegistry',
      'acadus.zotero.resolveConflicts',
    ],
    async () => (await import('../../forms/handlers')).FORM_HANDLERS,
  ),
  lazyHandlers<AcadusShell>(['acadus.importPyCharmSettings'], async () => {
    const { importSettingsHandlers } = await import('./importSettings');
    return importSettingsHandlers;
  }),
  lazyHandlers<AcadusShell>(
    ['acadus.regenerateAllStale', 'acadus.regenerateElement', 'acadus.propagateFromOutputs'],
    async () => (await import('../../run/handlers')).runHandlers,
  ),
  lazyHandlers<AcadusShell>(
    ['acadus.compile'],
    async () => (await import('../../latex/handlers')).latexHandlers,
  ),
  lazyHandlers<AcadusShell>(
    ['acadus.checkCitations'],
    async () => (await import('../../references/handlers')).referencesHandlers,
  ),
  lazyHandlers<AcadusShell>(
    ['acadus.connectOverleaf', 'acadus.pullFromOverleaf', 'acadus.pushToOverleaf'],
    async () => (await import('../../overleaf/handlers')).overleafHandlers,
  ),
  // E6: the knowledge base, the trajectory, Discuss Result and the implementation commands.
  lazyHandlers<AcadusShell>(
    KB_COMMAND_IDS,
    async () => (await import('../../kb/handlers')).KB_HANDLERS,
  ),
  lazyHandlers<AcadusShell>(
    IMPLEMENTATION_COMMAND_IDS,
    async () => (await import('../../implementation/handlers')).IMPLEMENTATION_HANDLERS,
  ),
];
