import {
  type AcadusWorkspace,
  type PropagationResult,
  type LocatedRule,
  modelAllowed,
  type ProposedRewrite,
  ruleInfo,
  TextRuleServiceKey,
  tryApplyRewrite,
  WordingServiceKey,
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

/**
 * Show each rewrite as a diff and write the approved ones. Approving a sentence with the rules above it also accepts
 * those rules, since the person saw both.
 */
async function approveRewrites(
  workspace: AcadusWorkspace,
  notifications: Notifications,
  rewrites: readonly ProposedRewrite[],
): Promise<{ approved: number; skipped: number }> {
  const { prompts, state } = workspace.platform;
  let approved = 0;
  let skipped = 0;
  for (const rewrite of rewrites) {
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
      await workspace.tryGet(WordingServiceKey)?.acceptRulesOf(rewrite);
      await state.update('acadus.onboarding.approved', true);
    } else {
      skipped += 1;
      void notifications.rewriteSkipped(reason);
    }
  }
  return { approved, skipped };
}

/** Have a model reword the sentences whose rule is broken, all or those `select` picks, and review each proposal. */
export async function suggestWording(
  workspace: AcadusWorkspace,
  notifications: Notifications,
  select?: (rule: LocatedRule) => boolean,
): Promise<void> {
  const { prompts } = workspace.platform;
  try {
    const { rewrites, failures, calls } = await prompts.withProgress(
      { title: 'Suggesting wording', cancellable: true, location: 'notification' },
      (operation) => workspace.get(WordingServiceKey).suggest(select, operation),
    );
    if (calls === 0) {
      void prompts.notify({ level: 'info', message: 'Every claim that can be tested holds.' });
    } else if (failures.length > 0) {
      void prompts.notify({
        level: 'warning',
        message: `${failures.length} ${failures.length === 1 ? 'sentence' : 'sentences'} got no new wording`,
        detail: failures.join('\n'),
      });
    }
    await approveRewrites(workspace, notifications, rewrites);
  } catch (error) {
    void prompts.notify({
      level: 'error',
      message: 'No wording could be suggested',
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Test the rules that the text states about its values, and say which the values now contradict. No model is called,
 * unless the setting asks for new wording: then each proposal is reviewed first, and what is still broken is shown.
 */
async function settleBrokenClaims(
  workspace: AcadusWorkspace,
  notifications: Notifications,
): Promise<void> {
  const broken = async (): Promise<LocatedRule[]> => {
    const report = await workspace.tryGet(TextRuleServiceKey)?.check();
    return report?.rules.filter((rule) => rule.state === 'broken') ?? [];
  };
  let rules = await broken();
  if (
    rules.length > 0 &&
    workspace.platform.settings.get('acadus.rules.onBroken') === 'suggest' &&
    (await modelAllowed(workspace))
  ) {
    await suggestWording(workspace, notifications);
    rules = await broken();
  }
  if (rules.length > 0) {
    void notifications.claimsBroken(workspace.root, rules.map(ruleInfo), () =>
      suggestWording(workspace, notifications),
    );
  }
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
  const failures = results.filter(isFailedRun);
  const successes = results.filter((result) => !isFailedRun(result));
  for (const failure of notificationTexts.distinctFailures(failures, options)) {
    void notifications.runFailure(failure, options);
  }

  const { approved, skipped } = await approveRewrites(
    workspace,
    notifications,
    successes.flatMap((result) => result.proposedRewrites),
  );
  const counts = countRun(successes);
  if (notificationTexts.showRunSummary(counts, failures.length))
    void notifications.runSuccess(counts);
  if (successes.length > 0) await settleBrokenClaims(workspace, notifications);
  return { failures: failures.length, approved, skipped };
}
