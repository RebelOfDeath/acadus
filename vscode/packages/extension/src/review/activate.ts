import type { AcadusShell } from '../shell/AcadusShell';
import { registerReview } from './registerReview';

/**
 * The review editor as a feature of the shell: registers its commands and plugs it into `Prompts.review`, so
 * Overleaf conflicts, `.bib` conflicts, template migration and implementation review open in it. AI
 * rewrites keep the whole approve or reject review of `Prompts.approveDiff` (decision L11).
 */
export function activateReview(shell: AcadusShell): { dispose(): void } {
  const service = registerReview({
    extensionUri: shell.context.extensionUri,
    subscriptions: shell.context.subscriptions,
    globalState: shell.context.globalState,
    log: shell.log,
  });
  shell.platform.prompts.setReviewer((request) => service.review(request));
  return {
    dispose: () => {
      shell.platform.prompts.setReviewer(undefined);
    },
  };
}
