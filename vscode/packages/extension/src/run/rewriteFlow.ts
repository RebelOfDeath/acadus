import {
  type AcadusWorkspace,
  type PropagationResult,
  type ProposedRewrite,
  TextRuleServiceKey,
  ruleInfo,
  tryApplyRewrite,
} from '@acadus/core';
import { countRun, isFailedRun, notificationTexts, type Notifications } from '../notifications';

export interface FlowSummary {
  readonly failures: number;
  readonly approved: number;
  readonly skipped: number;
}

/** The title of the review of one proposed rewrite. */
export function rewriteReviewTitle(rewrite: ProposedRewrite): string {
  return `Review rewrite in ${rewrite.manuscriptPath}`;
}

/** Test the rules the text states about its values, and say which the values now contradict. No model call. */
async function announceBrokenClaims(
  workspace: AcadusWorkspace,
  notifications: Notifications,
): Promise<void> {
  const report = await workspace.tryGet(TextRuleServiceKey)?.check();
  const broken = report?.rules.filter((rule) => rule.state === 'broken') ?? [];
  if (broken.length > 0) void notifications.claimsBroken(workspace.root, broken.map(ruleInfo));
}

/**
 * What happens after producers ran (Kotlin: `RewriteApprovalFlow.run`, parity items RWR-10, RWR-17, XC-02,
 * XC-03): a notification for each distinct failure, then every proposed rewrite of the others
 * is shown as a diff and approved or rejected, an approved one is applied as one undoable edit that saves the
 * file, one that no longer fits is reported as skipped, and the summary closes the flow (left out when a
 * producer failed and the others changed nothing). Then the text rules are tested, with one warning when some are broken. Nothing waits for
 * the notifications to be dismissed. Rewrites whose proposed text equals the original are not shown.
 */
export async function reviewResults(
  workspace: AcadusWorkspace,
  notifications: Notifications,
  results: readonly PropagationResult[],
  options: { timeoutSeconds: number },
): Promise<FlowSummary> {
  const { prompts, state } = workspace.platform;
  const failures = results.filter(isFailedRun);
  const successes = results.filter((result) => !isFailedRun(result));
  for (const failure of notificationTexts.distinctFailures(failures, options)) {
    void notifications.runFailure(failure, options);
  }

  let approved = 0;
  let skipped = 0;
  for (const rewrite of successes.flatMap((result) => result.proposedRewrites)) {
    if (rewrite.originalSentence === rewrite.proposedSentence) continue;
    const accepted = await prompts.approveDiff({
      title: rewriteReviewTitle(rewrite),
      path: rewrite.manuscriptPath,
      original: rewrite.originalSentence,
      proposed: rewrite.proposedSentence,
      originalLabel: 'Current',
      proposedLabel: 'Proposed',
      approveLabel: 'Approve',
      rejectLabel: 'Reject',
    });
    if (!accepted) {
      skipped += 1;
      continue;
    }
    const reason = await tryApplyRewrite(workspace, rewrite);
    if (reason === undefined) {
      approved += 1;
      await state.update('acadus.onboarding.approved', true);
    } else {
      skipped += 1;
      void notifications.rewriteSkipped(reason);
    }
  }
  const counts = countRun(successes);
  if (notificationTexts.showRunSummary(counts, failures.length))
    void notifications.runSuccess(counts);
  if (successes.length > 0) await announceBrokenClaims(workspace, notifications);
  return { failures: failures.length, approved, skipped };
}
