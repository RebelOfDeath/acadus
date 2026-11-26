import { areas } from 'virtual:acadus-areas';
import type { HandlerSource } from '../CommandRegistry';
import type { AcadusShell } from '../../shell/AcadusShell';

/**
 * Every source of command handlers, collected from the areas (`src/areas/*.ts`, see `shell/areas.ts`).
 * `package.json` declares all commands already, so an area adds handlers in its own file:
 *
 * ```ts
 * handlers: [lazyHandlers(['acadus.compile'], async () => (await import('../latex/handlers')).latexHandlers)]
 * ```
 *
 * The module exports a table `{ [commandId]: (shell, ...args) => unknown }`. It loads on the first call of
 * one of its commands. A command id that no area lists says "not available in this build yet". A test
 * fails when a source names an id that `package.json` does not declare, or when two sources claim one id.
 */
export const HANDLER_SOURCES: readonly HandlerSource<AcadusShell>[] = areas.flatMap(
  (area) => area.handlers ?? [],
);
