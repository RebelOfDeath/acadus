import {
  type AcadusWorkspace,
  discussResult,
  type DiscussResultHooks,
  type NotifyLevel,
  offerDiscussResult,
  type ResultFacts,
} from '@acadus/core';
import type { AcadusShell } from '../shell/AcadusShell';
import { kbRuntime } from './runtime';

/** The hooks the Discuss Result flow needs: the session opens in the knowledge base tab. */
export function discussHooks(shell: AcadusShell, workspace: AcadusWorkspace): DiscussResultHooks {
  return { openRoute: (route) => kbRuntime(shell).tabs.open(workspace, route) };
}

/**
 * Tells the person a result was recorded and offers Discuss this result (parity items IDX-35, ACT-95, XC-22).
 * Nothing is asked of a model without the confirmation of the flow, which names the cost. The returned promise ends
 * when the notification is gone; do not wait for it unless a test needs to.
 */
export function offerDiscussion(
  shell: AcadusShell,
  workspace: AcadusWorkspace,
  message: string,
  facts: ResultFacts,
  level: NotifyLevel = 'info',
): Promise<void> {
  return offerDiscussResult(workspace, message, facts, discussHooks(shell, workspace), level);
}

/** Start a session about a result now: the flow of Discuss this result without the notification before it. */
export function discussNow(
  shell: AcadusShell,
  workspace: AcadusWorkspace,
  facts: ResultFacts,
): Promise<void> {
  return discussResult(workspace, facts, discussHooks(shell, workspace));
}
