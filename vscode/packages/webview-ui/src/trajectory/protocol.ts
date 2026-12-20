import type { WithCommon } from '../protocol';

/** The kinds of event on a trajectory, in the order that settles events with the same instant (core: `EVENT_KINDS`). */
export type TrajectoryKind =
  | 'version'
  | 'grounding'
  | 'session'
  | 'related-idea'
  | 'plan'
  | 'code'
  | 'experiment'
  | 'run'
  | 'result'
  | 'status';

export type TrajectorySide = 'kb' | 'project';

/**
 * One row of the timeline as the page needs it. The host keeps the navigation targets and sends their labels, so
 * the page never decides what a click opens. `at` is milliseconds since the epoch, or `null` when the source gave
 * no time that parses.
 */
export interface TrajectoryRowData {
  /** The position in the host's list; the key of the row and what a request names. */
  readonly index: number;
  readonly at: number | null;
  readonly atText: string;
  readonly kind: TrajectoryKind;
  readonly title: string;
  readonly detail: string;
  readonly version: number | null;
  readonly sides: readonly TrajectorySide[];
  /** The labels of the targets, in the order they open in. */
  readonly targets: readonly string[];
}

export interface TrajectoryState {
  /** The root of the workspace folder, which the page keeps in its state so the panel can be restored. */
  readonly workspace: string;
  readonly ideaId: string;
  readonly title: string | null;
  readonly status: string | null;
  readonly currentVersion: number | null;
  readonly notes: readonly string[];
  readonly events: readonly TrajectoryRowData[];
}

export type TrajectoryProtocol = WithCommon<{
  requests: {
    /** Open a target of a row: the first one when `target` is left out. Resolves to whether something opened. */
    openTarget: { params: { event: number; target?: number }; result: boolean };
    /** Read the trajectory again. The new state arrives as the `state` event. */
    reload: { params: void; result: void };
  };
  events: { state: TrajectoryState };
  notifications: Record<string, never>;
}>;
