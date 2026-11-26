import type { AcadusShell } from '../shell/AcadusShell';
import { registerReview, type ReviewService } from './registerReview';

const services = new WeakMap<AcadusShell, ReviewService>();

/**
 * The review editor of this window, once the review feature has activated. Features that show a diff for reading,
 * without accept controls, use `reviewServiceOf(shell)?.review(request, { readOnly: true })`.
 */
export function reviewServiceOf(shell: AcadusShell): ReviewService | undefined {
  return services.get(shell);
}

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
  services.set(shell, service);
  shell.platform.prompts.setReviewer((request) => service.review(request));
  return {
    dispose: () => {
      services.delete(shell);
      shell.platform.prompts.setReviewer(undefined);
    },
  };
}
