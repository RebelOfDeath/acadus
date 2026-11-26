import { activatePdf } from '../pdf';
import { activateReview } from '../review';
import { activateViews } from '../views';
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
  // E1: the vscode-lm engine. Loaded after activation so the language model API is not touched at startup.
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
  // E3: the PDF viewer, the preview beside .tex editors and the compile command.
  activatePdf,
  // E5: the review editor behind Prompts.review. The forms load on their first command (handlers/index.ts).
  activateReview,
  // import { activateEditor } from '../editor';  -> activateEditor,
  // E4: the sidebar views. Registered synchronously, so the shell registers no placeholder for the views it claims.
  activateViews,
];
