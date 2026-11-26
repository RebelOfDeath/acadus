import {
  type AcadusWorkspace,
  type ImplementationOutcome,
  ImplementationServiceKey,
  FeedbackServiceKey,
  GitWork,
  type KbIdeaRow,
  isCancellation,
  ideaRefShort,
  javaDoubleToString,
  type Operation,
  osUserName,
  type Plan,
  PlanServiceKey,
  type PlanStatus,
  type ProposalDraft,
  planPath,
} from '@acadus/core';
import { background, describeError, TitledNotifier } from '../kb/background';
import { showBranchDiff, type ShowReview } from './branchDiff';

export const IMPLEMENTATION_TITLE = 'Acadus implementation';

/** What the implementation flows need from the editor besides the prompts of the workspace. */
export interface ImplementationFlowEnvironment {
  readonly workspace: AcadusWorkspace;
  /** The ideas of the knowledge base, for the chooser. Rejects when the knowledge base cannot list them. */
  listIdeas(operation: Operation): Promise<readonly KbIdeaRow[]>;
  /** Open a file of the project in an editor. */
  openFile(absolutePath: string): unknown;
  /**
   * The form that shows the proposals drafted from an implementation. Resolves with the ones the person kept, with
   * the text as edited, or `undefined` when the form was closed. Nothing is filed before it resolves.
   */
  feedbackForm(
    plan: Plan,
    drafts: readonly ProposalDraft[],
  ): PromiseLike<readonly ProposalDraft[] | undefined>;
  /** Show a diff for reading in the review editor (read-only: no accept controls, no result). */
  showReview: ShowReview;
}

function parts(env: ImplementationFlowEnvironment) {
  const { workspace } = env;
  return {
    plans: workspace.get(PlanServiceKey),
    impl: workspace.get(ImplementationServiceKey),
    prompts: workspace.platform.prompts,
    notifier: new TitledNotifier(workspace.platform.prompts, IMPLEMENTATION_TITLE),
  };
}

/** `<title or id>` with `<type>, <status>, v<n>` for the idea chooser. */
export function ideaChoice(idea: KbIdeaRow) {
  return {
    value: idea,
    label: idea.title.trim() === '' ? idea.id : idea.title,
    description: `${idea.type}, ${idea.status}, v${idea.version}`,
  };
}

/** Plan from Idea (parity items IMP-05, ACT-20). `ideaId` skips the question. */
export async function planFromIdea(
  env: ImplementationFlowEnvironment,
  ideaId?: string,
): Promise<void> {
  const { prompts, notifier } = parts(env);
  if (ideaId !== undefined) return startPlanning(env, ideaId);
  const listed = await background(prompts, 'Listing ideas', (operation) =>
    env.listIdeas(operation),
  );
  if (listed.kind === 'cancelled') return;
  if (listed.kind === 'failed') return void notifier.notify(listed.message, 'error');
  if (listed.value.length === 0) {
    void notifier.notify(
      'The knowledge base has no ideas yet. Record one with `acadus-kb ideation new` or in the Ideas view.',
    );
    return;
  }
  const chosen = await prompts.pick(listed.value.map(ideaChoice), { title: 'Plan from idea' });
  if (chosen) await startPlanning(env, chosen.id);
}

async function startPlanning(env: ImplementationFlowEnvironment, ideaId: string): Promise<void> {
  const { plans, prompts, notifier } = parts(env);
  const planned = await background(prompts, `Planning ${ideaId}`, (operation) =>
    plans.planFromIdea(ideaId, operation),
  );
  if (planned.kind === 'cancelled') return;
  if (planned.kind === 'failed') return void notifier.notify(planned.message, 'error');
  const plan = planned.value;
  await env.openFile(env.workspace.resolve(planPath(plan.id)));
  void notifier.notify(
    `Drafted plan ${plan.id} for ${ideaRefShort(plan.idea)}. Edit it, then approve it.`,
  );
}

/** Approve Plan (parity items IMP-07, ACT-21). Resolves with whether the plan was approved. */
export async function approvePlan(
  env: ImplementationFlowEnvironment,
  planId: string,
): Promise<boolean> {
  const { plans, prompts, notifier } = parts(env);
  let plan: Plan;
  try {
    plan = await plans.load(planId);
  } catch (error) {
    void notifier.notify(describeError(error), 'error');
    return false;
  }
  const who = osUserName() ?? 'unknown';
  const yes = await prompts.confirm({
    title: 'Approve plan',
    message: `Approve plan ${plan.id} for ${ideaRefShort(plan.idea)}, as ${who}?\nAn agent will build exactly what it says.`,
    confirmLabel: 'Approve',
  });
  if (!yes) return false;
  try {
    await plans.approve(planId, who);
  } catch (error) {
    void notifier.notify(describeError(error), 'error');
    return false;
  }
  void notifier.notify(`Plan ${planId} is approved. Use Implement plan to start the agent.`);
  return true;
}

/**
 * The plans with `status` (any plan that has an implementation record when `status` is `undefined`), chosen by the
 * person when several fit. One plan is taken without asking, and none gives a warning.
 */
export async function choosePlan(
  env: ImplementationFlowEnvironment,
  status: PlanStatus | undefined,
  title: string,
): Promise<Plan | undefined> {
  const { plans, impl, prompts, notifier } = parts(env);
  const all = await plans.list();
  const fitting: Plan[] = [];
  for (const plan of all) {
    if (
      status !== undefined ? plan.status === status : (await impl.findRecord(plan.id)) !== undefined
    ) {
      fitting.push(plan);
    }
  }
  if (fitting.length === 0) {
    void notifier.notify(
      `There is no ${status ?? 'implemented or started'} plan in .acadus/plans/.`,
      'warning',
    );
    return undefined;
  }
  const only = fitting.length === 1 ? fitting[0] : undefined;
  if (only) return only;
  return await prompts.pick(
    fitting.map((plan) => ({ value: plan, label: plan.id, description: plan.title })),
    { title },
  );
}

/** Implement Plan (parity items IMP-15, ACT-22): confirm, run the agent in a worktree, report, offer the feedback form. */
export async function implementPlan(env: ImplementationFlowEnvironment, plan: Plan): Promise<void> {
  const { impl, prompts, notifier } = parts(env);
  const { workspace } = env;
  const settings = workspace.platform.settings;
  const git = new GitWork(workspace.platform.process, workspace.root);
  const planCommitted = await git.isCommittedUnchanged(planPath(plan.id)).catch(() => false);
  const lines = [
    `Branch: ${impl.branchName(plan.id)}`,
    `Worktree: ${await impl.worktreePath(plan.id)}`,
    `Limits: ${settings.get('acadus.implementation.timeoutMinutes')} minutes, ${javaDoubleToString(settings.get('acadus.implementation.maxCostUsd'))} USD (where the engine can enforce it).`,
    'The agent works only in the worktree, never pushes or merges, and you review the diff afterwards.',
  ];
  if (!planCommitted) {
    lines.push(
      '',
      'The plan file is not committed. Acadus will commit it first so the branch has it.',
    );
  }
  const yes = await prompts.confirm({
    title: `Start an agent on plan ${plan.id}?`,
    message: lines.join('\n'),
    level: 'cost',
    confirmLabel: 'Implement',
  });
  if (!yes) return;
  let outcome: ImplementationOutcome;
  try {
    outcome = await prompts.withProgress(
      { title: `Implementing ${plan.id}`, cancellable: true },
      async (operation) => {
        operation.progress.report({ message: 'Preparing the branch and worktree' });
        const prepared = await impl.prepare(plan.id, !planCommitted, operation);
        operation.progress.report({ message: `The agent is working on ${plan.id}` });
        return await impl.execute(prepared, operation);
      },
    );
  } catch (error) {
    if (!isCancellation(error)) void notifier.notify(describeError(error), 'error');
    return;
  }
  await showOutcome(env, plan, outcome);
}

/** The text of the notification after a run (parity item IMP-15). */
export function outcomeText(outcome: ImplementationOutcome): string {
  const record = outcome.record;
  let text: string;
  if (record.state === 'abandoned') {
    text = `Implementation ${record.id} was cancelled and marked abandoned. The worktree is at ${outcome.worktree}.`;
  } else if (record.state === 'done') {
    text = `Implementation ${record.id} is done: all checks passed on branch ${record.branch}.`;
  } else {
    const failed = record.checks
      .filter((check) => check.status !== 'passed')
      .map(
        (check) =>
          `${check.check} ${check.status}${check.message ? ` (${check.message.slice(0, 160)})` : ''}`,
      );
    text = `Implementation ${record.id} failed: ${failed.join('; ')}`;
  }
  return text + outcome.warnings.map((warning) => `\n${warning}`).join('');
}

async function showOutcome(
  env: ImplementationFlowEnvironment,
  plan: Plan,
  outcome: ImplementationOutcome,
): Promise<void> {
  const { notifier } = parts(env);
  const record = outcome.record;
  void notifier.notify(
    outcomeText(outcome),
    outcome.done ? 'info' : 'warning',
    record.state === 'abandoned'
      ? []
      : [{ id: 'review', label: 'Review the diff', run: () => reviewImplementation(env, plan.id) }],
  );
  const summary = outcome.summary;
  if (record.state === 'abandoned' || summary === undefined) return;
  const drafts = env.workspace.get(FeedbackServiceKey).draft(plan, summary);
  if (drafts.length > 0) await fileFeedback(env, plan, drafts);
}

/** The feedback form and the filing of what the person kept (parity items IMP-17, ACT-97). */
export async function fileFeedback(
  env: ImplementationFlowEnvironment,
  plan: Plan,
  drafts: readonly ProposalDraft[],
): Promise<void> {
  const { impl, prompts, notifier } = parts(env);
  const chosen = await env.feedbackForm(plan, drafts);
  if (chosen === undefined || chosen.length === 0) return;
  const filed = await background(prompts, 'Filing proposals', async (operation) => {
    const ids = (await env.workspace.get(FeedbackServiceKey).file(chosen, operation)).map(
      (proposal) => proposal.id,
    );
    if (ids.length > 0) await impl.recordSuggestions(plan.id, ids);
    return ids;
  });
  if (filed.kind === 'cancelled') return;
  if (filed.kind === 'failed') return void notifier.notify(filed.message, 'error');
  void notifier.notify(
    `Filed ${filed.value.length} proposal(s) in the knowledge base for a person to accept or drop.`,
  );
}

/** Review Implementation (parity items IMP-19, ACT-23): the branch against the commit it started from. */
export async function reviewImplementation(
  env: ImplementationFlowEnvironment,
  planId: string,
): Promise<void> {
  const { impl, notifier } = parts(env);
  const { workspace } = env;
  const found = await impl.findRecord(planId);
  if (!found) {
    void notifier.notify(`No implementation record for plan ${planId}.`, 'warning');
    return;
  }
  const { record, dir } = found;
  const git = new GitWork(workspace.platform.process, workspace.root);
  const tip = (await git.resolve(record.branch)) ?? record.head_commit ?? undefined;
  if (tip === undefined) {
    void notifier.notify(`The branch ${record.branch} is gone.`, 'warning');
    return;
  }
  const shown = await showBranchDiff(
    workspace,
    dir,
    {
      base: record.base_commit,
      head: tip,
      title: `Implementation of ${planId}`,
    },
    env.showReview,
  );
  if (shown.kind === 'failed') void notifier.notify(shown.message, 'error');
  else if (shown.kind === 'empty') {
    void notifier.notify('The branch has no changes against its base commit.', 'warning');
  }
}

/** Mark Plan Implemented (parity items IMP-20, ACT-24). */
export async function markImplemented(
  env: ImplementationFlowEnvironment,
  planId: string,
): Promise<boolean> {
  const { plans, impl, prompts, notifier } = parts(env);
  if (!(await impl.isMerged(planId).catch(() => false))) {
    const yes = await prompts.confirm({
      title: 'Mark plan implemented',
      message: `The branch of plan ${planId} is not merged into the current branch. Mark the plan implemented anyway?`,
      level: 'danger',
      confirmLabel: 'Mark Implemented',
    });
    if (!yes) return false;
  }
  try {
    await plans.setStatus(planId, 'implemented');
  } catch (error) {
    void notifier.notify(describeError(error), 'error');
    return false;
  }
  void notifier.notify(`Plan ${planId} is marked implemented.`);
  return true;
}

/**
 * Offers Mark Plan Implemented for each approved plan whose branch is merged (parity items IMP-21, XC-52). Each
 * plan is offered once per session.
 *
 * FIXED: the Kotlin `offerMerged` adds a plan to its once-per-session set before it checks `isMerged`, so a plan that
 * was not merged at the first check was never offered again, however often the repository changed afterwards. Here
 * a plan joins the set only when its offer is made. A check that fails counts as not merged and is repeated at the
 * next change.
 */
export class MergedOffer {
  private readonly offered = new Set<string>();
  private running: Promise<void> | undefined;
  private again = false;

  constructor(private readonly env: ImplementationFlowEnvironment) {}

  /** Look at the plans now. Calls that arrive while a check runs make it run once more, so no change is missed. */
  check(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.run().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async run(): Promise<void> {
    do {
      this.again = false;
      await this.once();
    } while (this.again);
  }

  private async once(): Promise<void> {
    const { plans, impl, notifier } = parts(this.env);
    let all: Plan[];
    try {
      all = await plans.list();
    } catch {
      return;
    }
    for (const plan of all) {
      if (plan.status !== 'approved' || this.offered.has(plan.id)) continue;
      if ((await impl.findRecord(plan.id).catch(() => undefined)) === undefined) continue;
      if (!(await impl.isMerged(plan.id).catch(() => false))) continue;
      this.offered.add(plan.id);
      void notifier.notify(`The branch of plan ${plan.id} is merged.`, 'info', [
        {
          id: 'mark',
          label: 'Mark plan implemented',
          run: () => markImplemented(this.env, plan.id),
        },
      ]);
    }
  }
}
