import type { Trajectory } from '@acadus/core';
import type { TrajectoryState } from '@acadus/webview-ui/trajectory/protocol';

/** The title of the panel: `Trajectory: <idea id without idea->, first 28 characters` (parity item IDX-30). */
export function panelTitle(ideaId: string): string {
  return `Trajectory: ${ideaId.replace(/^idea-/, '').slice(0, 28)}`;
}

/** What the page shows for a trajectory. The navigation targets stay with the host; the page gets their labels. */
export function trajectoryState(trajectory: Trajectory, workspaceRoot: string): TrajectoryState {
  return {
    workspace: workspaceRoot,
    ideaId: trajectory.ideaId,
    title: trajectory.title,
    status: trajectory.status,
    currentVersion: trajectory.currentVersion,
    notes: trajectory.notes,
    events: trajectory.events.map((event, index) => ({
      index,
      at: event.at,
      atText: event.atText,
      kind: event.kind,
      title: event.title,
      detail: event.detail,
      version: event.version,
      sides: event.sides,
      targets: event.targets.map((target) => target.label),
    })),
  };
}
