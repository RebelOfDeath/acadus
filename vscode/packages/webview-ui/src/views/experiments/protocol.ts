import type { WithCommon } from '../../protocol';

/** One row of the experiment list (parity item IDX-02). Texts are formatted by the host. */
export interface ExperimentRow {
  readonly id: string;
  readonly producer: string;
  /** `idea@version`, several joined by `, `. */
  readonly idea: string;
  /** `not-started`, `running`, `complete`, `incomplete`, or `invalid`. */
  readonly state: string;
  readonly valid: boolean;
  /** Runs that ended, runs planned, and the split of the ended runs, for the bar. `null` when unknown. */
  readonly progress: {
    readonly ended: number;
    readonly planned: number;
    readonly finished: number;
    readonly failed: number;
    readonly active: number;
    readonly cancelled: number;
    readonly lost: number;
  } | null;
  /** `3/8`. */
  readonly progressText: string;
  /** `3/8 ended, 1 failed, 0 cancelled, 0 lost`. */
  readonly progressTitle: string;
  /** The problems of an invalid file, else `1 failed, 2 cancelled`. */
  readonly problems: string;
  /** The Cancel button applies: running, or runs queued or running. */
  readonly canCancel: boolean;
  /** The experiment declares `tests`, so Idea Trajectory applies. */
  readonly hasIdea: boolean;
  /** The first idea to open the trajectory of. */
  readonly firstIdea: string;
}

export interface ExperimentRunRow {
  readonly index: number;
  readonly configuration: string;
  readonly seed: number | null;
  readonly state: string;
  readonly runId: string;
  readonly scheduler: string;
  readonly reused: string;
}

export interface CompareRow {
  readonly key: string;
  /** Configuration key, else id. */
  readonly configuration: string;
  readonly configId: string;
  readonly metric: string;
  readonly meanStd: string;
  readonly mean: number | null;
  readonly n: number;
  readonly min: string;
  readonly minValue: number | null;
  readonly max: string;
  readonly maxValue: number | null;
  readonly finished: number;
  readonly problems: string;
}

/** What selecting an experiment shows (parity item IDX-03). */
export interface ExperimentDetail {
  readonly experimentId: string;
  /** The line above the tables, or the error text. */
  readonly summary: string;
  readonly invalid: boolean;
  readonly runs: readonly ExperimentRunRow[];
  readonly comparison: readonly CompareRow[];
  /** The empty text of the comparison table. */
  readonly compareEmpty: string;
}

export type ExperimentsState =
  | { readonly kind: 'needsExp' }
  /** The runner is acadus-exp, and no acadus-exp executable was found. */
  | { readonly kind: 'expMissing' }
  | {
      readonly kind: 'ready';
      readonly experiments: readonly ExperimentRow[];
      /** An error from `experiment list`, shown as the table's empty text. */
      readonly error?: string;
      /** An experiment to select, asked for by `acadus.experiments.reveal` (a trajectory row names it). Sent once. */
      readonly reveal?: string;
    };

export type ExperimentsProtocol = WithCommon<{
  requests: { loadDetail: { params: { id: string }; result: ExperimentDetail } };
  events: { state: ExperimentsState };
  notifications: Record<string, never>;
}>;
