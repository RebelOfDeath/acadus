import type { CancellationToken } from './cancellation';
import type { Disposable } from './disposable';

/**
 * Time and timers. Code that waits or polls (run watchers with back-off, auto-pull, debounce) takes a
 * Clock so tests can move time by hand.
 */
export interface Clock {
  /** Milliseconds since the Unix epoch, like `Date.now()`. */
  now(): number;
  /** Milliseconds from an arbitrary origin that only moves forward, for measuring durations. */
  monotonic(): number;
  /**
   * Resolve after `ms`. Rejects with `CancelledError` when `token` is cancelled first. A cancelled sleep
   * leaves no timer behind.
   */
  sleep(ms: number, token?: CancellationToken): Promise<void>;
  /** Run `callback` once after `ms`. Dispose the handle to cancel it. */
  setTimer(callback: () => void, ms: number): Disposable;
}
