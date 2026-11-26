import {
  CancelledError,
  type CancellationToken,
  type Clock,
  type Disposable,
  toDisposable,
} from '../contracts';

/** {@link Clock} over the system clock and Node timers. */
export class SystemClock implements Clock {
  now(): number {
    return Date.now();
  }

  monotonic(): number {
    return performance.now();
  }

  sleep(ms: number, token?: CancellationToken): Promise<void> {
    return new Promise((resolve, reject) => {
      if (token?.isCancellationRequested) {
        reject(new CancelledError());
        return;
      }
      const subscription: { handle?: Disposable } = {};
      const timer = setTimeout(
        () => {
          subscription.handle?.dispose();
          resolve();
        },
        Math.max(0, ms),
      );
      subscription.handle = token?.onCancellationRequested(() => {
        clearTimeout(timer);
        subscription.handle?.dispose();
        reject(new CancelledError());
      });
    });
  }

  setTimer(callback: () => void, ms: number): Disposable {
    const timer = setTimeout(callback, Math.max(0, ms));
    return toDisposable(() => clearTimeout(timer));
  }
}
