import type { HandlerSource } from '../commands/CommandRegistry';
import type { AcadusShell, FeatureActivator } from './AcadusShell';

/**
 * One part of the extension: its feature activators and its command handlers. A workstream adds a file
 * `src/areas/<name>.ts` that exports `area`; the build and the tests collect every file of that folder
 * (`scripts/areas-module.mjs`), so no shared list is edited. Files are collected in name order.
 *
 * - `features`: activated once the shell is up (providers, views, editors). Return what to dispose.
 *   Heavy modules are imported lazily inside the activator.
 * - `handlers`: sources of command handlers (`handlers(table)` or `lazyHandlers(ids, load)`), registered
 *   in the command registry. `package.json` already declares the commands of `tools/parity/actions.md`; a
 *   command no area handles says it is not available in this build yet. A test fails when two areas claim
 *   one command or an area names a command that `package.json` does not declare.
 */
export interface Area {
  readonly features?: readonly FeatureActivator[];
  readonly handlers?: readonly HandlerSource<AcadusShell>[];
}
