import { type AcadusWorkspace, PlanServiceKey, type Plan, type PlanStatus } from '@acadus/core';
import type { AcadusShell } from '../shell/AcadusShell';
import { commandTarget } from '../kb/arguments';
import { implementationEnvironment } from '../kb/runtime';
import { saveIfDirty, workspaceFor } from '../kb/targets';
import {
  approvePlan,
  choosePlan,
  implementPlan,
  markImplemented,
  planFromIdea,
  reviewImplementation,
} from './flows';

const PLAN_FILE = /^\.acadus\/plans\/([^/]+)\.md$/;

/** The plan a command was asked about: the id it carries, or the plan file it was run on. */
function planIdOf(workspace: AcadusWorkspace, argument: unknown): string | undefined {
  const target = commandTarget(argument);
  if (target.planId !== undefined) return target.planId;
  if (target.uri === undefined) return undefined;
  const relative = workspace.relativeOf(target.uri.fsPath);
  return relative === undefined ? undefined : PLAN_FILE.exec(relative)?.[1];
}

/**
 * The plan to act on: the one named by the caller, else the one the editor shows, else a choice among the plans
 * with `status` (the plans that have an implementation record when it is `undefined`).
 */
async function planFor(
  shell: AcadusShell,
  workspace: AcadusWorkspace,
  argument: unknown,
  status: PlanStatus | undefined,
  title: string,
): Promise<Plan | undefined> {
  const env = implementationEnvironment(shell, workspace);
  const id = planIdOf(workspace, argument);
  if (id !== undefined) {
    try {
      return await workspace.get(PlanServiceKey).load(id);
    } catch (error) {
      await workspace.platform.prompts.notify({
        level: 'error',
        message: `Acadus implementation: ${error instanceof Error ? error.message : String(error)}`,
      });
      return undefined;
    }
  }
  return await choosePlan(env, status, title);
}

async function run(
  shell: AcadusShell,
  argument: unknown,
  work: (workspace: AcadusWorkspace) => Promise<unknown>,
): Promise<unknown> {
  const workspace = await workspaceFor(shell, commandTarget(argument), argument);
  return workspace ? await work(workspace) : undefined;
}

/** The handlers of the implementation commands (parity items ACT-20 to ACT-24). */
export const IMPLEMENTATION_HANDLERS = {
  'acadus.implementation.planFromIdea': (shell: AcadusShell, argument?: unknown) =>
    run(shell, argument, (ws) =>
      planFromIdea(implementationEnvironment(shell, ws), commandTarget(argument).ideaId),
    ),
  'acadus.implementation.approvePlan': (shell: AcadusShell, argument?: unknown) =>
    run(shell, argument, async (ws) => {
      const fromFile = commandTarget(argument).uri;
      if (fromFile) await saveIfDirty(fromFile.fsPath);
      const plan = await planFor(shell, ws, argument, 'draft', 'Approve plan');
      if (plan) await approvePlan(implementationEnvironment(shell, ws), plan.id);
    }),
  'acadus.implementation.implementPlan': (shell: AcadusShell, argument?: unknown) =>
    run(shell, argument, async (ws) => {
      const plan = await planFor(shell, ws, argument, 'approved', 'Implement plan');
      if (plan) await implementPlan(implementationEnvironment(shell, ws), plan);
    }),
  'acadus.implementation.review': (shell: AcadusShell, argument?: unknown) =>
    run(shell, argument, async (ws) => {
      const plan = await planFor(shell, ws, argument, undefined, 'Review implementation');
      if (plan) await reviewImplementation(implementationEnvironment(shell, ws), plan.id);
    }),
  'acadus.implementation.markImplemented': (shell: AcadusShell, argument?: unknown) =>
    run(shell, argument, async (ws) => {
      const plan = await planFor(shell, ws, argument, 'approved', 'Mark plan implemented');
      if (plan) await markImplemented(implementationEnvironment(shell, ws), plan.id);
    }),
};
