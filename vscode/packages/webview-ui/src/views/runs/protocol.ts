import type { WithCommon } from '../../protocol';

/** The states a run row can show. `timed-out` is a failed run that hit its time limit. */
export type RunDisplayState =
  'queued' | 'running' | 'finished' | 'failed' | 'timed-out' | 'cancelled' | 'lost';

/** One row of the Runs table, with every text already formatted by the host (parity item RUN-48). */
export interface RunRow {
  readonly id: string;
  readonly producer: string;
  /** The file extension of the producer's script, for a file icon, or empty. */
  readonly scriptExtension: string;
  /** `Nov 26, 14:05`, or the raw text when the timestamp does not parse. */
  readonly started: string;
  /** The timestamp as written, to sort by. Empty when the record has none. */
  readonly startedSort: string;
  readonly state: RunDisplayState;
  /** `finished`, `failed, exit 2`, `timed out`, and so on. */
  readonly stateText: string;
  readonly runner: string;
  readonly target: string;
  readonly detail: string;
  /** `1.5 s`, or empty. */
  readonly duration: string;
  readonly durationMs: number | null;
  /** Queued or running. */
  readonly active: boolean;
  /** The record was written by acadus-exp, so Cancel and Refresh apply. */
  readonly viaExp: boolean;
  /** The record names a stderr or stdout file. */
  readonly hasLogs: boolean;
}

export interface RunsState {
  readonly runs: readonly RunRow[];
  /** Whether more records exist than the 200 shown. */
  readonly truncated: boolean;
  /** A one-time hint to show (parity item XC-26), or `undefined`. */
  readonly hint?: string;
}

export type RunsProtocol = WithCommon<{
  requests: {
    /** Open the log of a run (stderr, else stdout). Resolves to whether a file opened. */
    openLogs: { params: { runId: string }; result: boolean };
  };
  events: { state: RunsState };
  notifications: Record<string, never>;
}>;
