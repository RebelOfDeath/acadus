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
  lazyHandlers<AcadusShell>(['acadus.importPyCharmSettings'], async () => {
    const { importSettingsHandlers } = await import('./importSettings');
    return importSettingsHandlers;
  }),
];
