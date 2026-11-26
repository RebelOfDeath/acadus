import type { AcadusWorkspace, HostedKb } from '@acadus/core';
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
