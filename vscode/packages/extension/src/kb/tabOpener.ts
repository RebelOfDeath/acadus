import {
  type AcadusWorkspace,
  type HostedKb,
  KbTabOpenerKey,
  type ServiceRegistration,
} from '@acadus/core';
import type { AcadusShell } from '../shell/AcadusShell';
import { kbRuntime, trajectoryEnvironment } from './runtime';
import { showIdeaTrajectory } from './trajectory/flows';

/**
 * What the `acadus_*` tools ask of the editor besides asking questions: show a page of the knowledge base, or the
 * trajectory of an idea, in an editor tab (the shape of `KbTabOpener` of the ops area). The tools of the MCP host
 * resolve it for the workspace they act on.
 */
export interface TabOpener {
  openKnowledgeBase(route: string, hosted?: HostedKb): Promise<void>;
  openTrajectory(ideaId: string): Promise<void>;
}

export function createTabOpener(shell: AcadusShell, workspace: AcadusWorkspace): TabOpener {
  return {
    openKnowledgeBase: (route, hosted) => kbRuntime(shell).tabs.open(workspace, route, hosted),
    openTrajectory: async (ideaId) => {
      await showIdeaTrajectory(trajectoryEnvironment(shell, workspace), ideaId);
    },
  };
}

let boundShell: AcadusShell | undefined;

/** The feature binds the shell once it is up; the registration below needs it when a tool asks for a tab. */
export function bindTabOpener(shell: AcadusShell): { dispose(): void } {
  boundShell = shell;
  return {
    dispose: () => {
      if (boundShell === shell) boundShell = undefined;
    },
  };
}

/**
 * Registers the tab opener of the workspace under the key the `acadus_*` tools resolve (`acadus_kb_open`,
 * `acadus_idea_trajectory` with `open`, the discuss tools). Without a shell, which only happens before the
 * features activate, the opener says so instead of showing nothing.
 */
export const registerKbTabOpener: ServiceRegistration = (registry) =>
  registry.register(KbTabOpenerKey, (workspace): TabOpener => {
    const shell = (): AcadusShell => {
      if (!boundShell) throw new Error('The knowledge base tabs are not available yet.');
      return boundShell;
    };
    return {
      openKnowledgeBase: (route, hosted) =>
        createTabOpener(shell(), workspace).openKnowledgeBase(route, hosted),
      openTrajectory: (ideaId) => createTabOpener(shell(), workspace).openTrajectory(ideaId),
    };
  });
