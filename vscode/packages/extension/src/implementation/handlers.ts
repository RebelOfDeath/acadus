import {
  type AcadusWorkspace,
  PlanServiceKey,
  type Plan,
  type PlanStatus,
  planPath,
} from '@acadus/core';
import type { AcadusShell } from '../shell/AcadusShell';
import { commandTarget } from '../kb/arguments';
import { implementationEnvironment } from '../kb/runtime';
import { activeFile, saveIfDirty, workspaceFor } from '../kb/targets';
import { planIdOfPath } from './lensModel';
import {
  approvePlan,
  choosePlan,
  implementPlan,
  markImplemented,
  planFromIdea,
  reviewImplementation,
} from './flows';

/**
 * The plan a command was asked about: the id it carries, the plan file it was run on, or the plan file open in the
 * active editor (the Command Palette passes nothing, parity item IMP-07).
 */
export function planIdOf(
  workspace: AcadusWorkspace,
  argument: unknown,
  activeFilePath: string | undefined,
): string | undefined {
  const target = commandTarget(argument);
  if (target.planId !== undefined) return target.planId;
  const file = target.uri?.fsPath ?? (target.ideaId === undefined ? activeFilePath : undefined);
  if (file === undefined) return undefined;
  const relative = workspace.relativeOf(file);
  return relative === undefined ? undefined : planIdOfPath(relative);
}

/**
 * The plan to act on: the one named by the caller, else the plan file in the editor, else a choice among the plans
 * with `status` (the plans that have an implementation record when it is `undefined`). With `saveFirst`, a plan
 * file with unsaved edits is saved before the plan is read, so the plan that is approved or implemented is the one
 * on screen (a CodeLens passes an id, never the file).
 */
async function planFor(
  shell: AcadusShell,
  workspace: AcadusWorkspace,
  argument: unknown,
  status: PlanStatus | undefined,
  title: string,
  saveFirst = false,
): Promise<Plan | undefined> {
  const env = implementationEnvironment(shell, workspace);
  const id = planIdOf(workspace, argument, activeFile());
  if (id !== undefined) {
    if (saveFirst) await saveIfDirty(workspace.resolve(planPath(id)));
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
      const plan = await planFor(shell, ws, argument, 'draft', 'Approve plan', true);
      if (plan) await approvePlan(implementationEnvironment(shell, ws), plan.id);
    }),
  'acadus.implementation.implementPlan': (shell: AcadusShell, argument?: unknown) =>
    run(shell, argument, async (ws) => {
      const plan = await planFor(shell, ws, argument, 'approved', 'Implement plan', true);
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
