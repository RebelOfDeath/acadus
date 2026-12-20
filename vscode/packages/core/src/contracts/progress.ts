import { type CancellationToken, NEVER_CANCELLED } from './cancellation';

/**
 * One progress report. `message` is the main line (Kotlin `indicator.text`), `detail` the second line
 * (`indicator.text2`), `increment` a share of the whole in percent, as in `vscode.Progress`.
 */
export interface ProgressStep {
  message?: string;
  detail?: string;
  increment?: number;
}

/** Receives progress reports. Structurally compatible with `vscode.Progress<{message?; increment?}>`. */
export interface Progress<T> {
  report(value: T): void;
}

/**
 * What long work takes in place of IntelliJ's `ProgressIndicator`: where to report and how to learn
 * that the caller gave up. Both parts are optional for the caller, never for the callee: use
 * {@link NO_OPERATION} when there is nothing to pass.
 */
export interface Operation {
  readonly progress: Progress<ProgressStep>;
  readonly token: CancellationToken;
}

/** Discards every report. */
export const NO_PROGRESS: Progress<ProgressStep> = Object.freeze({ report() {} });

/** An {@link Operation} with no progress display and no cancellation. */
export const NO_OPERATION: Operation = Object.freeze({
  progress: NO_PROGRESS,
  token: NEVER_CANCELLED,
});

/** Build an {@link Operation}, filling in what the caller left out. */
export function operation(parts: {
  progress?: Progress<ProgressStep>;
  token?: CancellationToken;
}): Operation {
  return { progress: parts.progress ?? NO_PROGRESS, token: parts.token ?? NEVER_CANCELLED };
}
