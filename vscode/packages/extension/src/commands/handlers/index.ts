import { type HandlerSource, handlers, lazyHandlers } from '../CommandRegistry';
import { shellCommandIds as pdfCommandIds } from '../../pdf/commands';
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
  lazyHandlers<AcadusShell>(
    pdfCommandIds,
    async () => (await import('../../pdf/handlers')).pdfHandlers,
  ),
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
      'acadus.searchZoteroLibrary',
    ],
    async () => (await import('../../forms/handlers')).FORM_HANDLERS,
  ),
  lazyHandlers<AcadusShell>(['acadus.importPyCharmSettings'], async () => {
    const { importSettingsHandlers } = await import('./importSettings');
    return importSettingsHandlers;
  }),
  lazyHandlers<AcadusShell>(
    [
      'acadus.regenerateAllStale',
      'acadus.regenerateElement',
      'acadus.propagateFromOutputs',
      'acadus.openRunLogs',
    ],
    async () => (await import('../../run/handlers')).runHandlers,
  ),
  lazyHandlers<AcadusShell>(
    [
      'acadus.bindFigure',
      'acadus.toggleBold',
      'acadus.toggleItalic',
      'acadus.toggleUnderline',
      'acadus.toggleLink',
      'acadus.updateToLatestResult',
    ],
    async () => (await import('../../editor/handlers')).editorHandlers,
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
  lazyHandlers<AcadusShell>(
    ['acadus.installAcadusExp', 'acadus.detectAcadusExp'],
    async () => (await import('../../exp/handlers')).expHandlers,
  ),
];
