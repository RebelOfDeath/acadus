import type { AcadusShell } from '../shell/AcadusShell';
import { registerReview, type ReviewService } from './registerReview';

const serviceByShell = new WeakMap<AcadusShell, ReviewService>();

/**
 * The review editor of this window, once `activateReview` ran (the shell does that at startup). Call
 * `reviewOf(shell).review(request, { readOnly: true })` to show files for reading, as the implementation
 * review does; `Prompts.review` is the same editor with Apply and Discard.
 */
export function reviewOf(shell: AcadusShell): ReviewService {
  const service = serviceByShell.get(shell);
  if (!service) throw new Error('The review editor is not active yet.');
  return service;
}

/**
 * The review editor as a feature of the shell: registers its commands and plugs it into `Prompts.review`, so
 * Overleaf conflicts, `.bib` conflicts, template migration and implementation review open in it. An AI
 * rewrite opens in it too, as one change that is approved or rejected as a whole (`Prompts.approveDiff`,
 * decision L11).
 */
export function activateReview(shell: AcadusShell): { dispose(): void } {
  const service = registerReview({
    extensionUri: shell.context.extensionUri,
    subscriptions: shell.context.subscriptions,
    globalState: shell.context.globalState,
    log: shell.log,
  });
  serviceByShell.set(shell, service);
  shell.platform.prompts.setReviewer((request) => service.review(request));
  return {
    dispose: () => {
      serviceByShell.set(shell, service);
      shell.platform.prompts.setReviewer(undefined);
    },
  };
}
