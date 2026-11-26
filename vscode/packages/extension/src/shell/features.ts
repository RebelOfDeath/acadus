import type { FeatureActivator } from './AcadusShell';

/**
 * The features of the other extension workstreams, activated in this order once the shell is up. Each
 * workstream exports one activator from its own folder and adds one line here:
 *
 *   E2 `../editor`, E3 `../pdf`, E4 `../views`, E5 `../review` and `../forms`, E6 `../kb` and
 *   `../implementation`, E7 `../mcp`.
 *
 * An activator registers its providers, commands handlers (through `shell.commands.add`) and views (after
 * `shell.claimView`). Heavy modules are imported lazily inside it.
 */
export const FEATURE_ACTIVATORS: readonly FeatureActivator[] = [
  // import { activateEditor } from '../editor';  -> activateEditor,
];
