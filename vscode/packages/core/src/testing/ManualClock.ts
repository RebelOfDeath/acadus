import {
  CancelledError,
  type CancellationToken,
  type Clock,
  type Disposable,
  toDisposable,
} from '../contracts';

interface Timer {
  at: number;
  seq: number;
  callback: () => void;
}

/**
 * A {@link Clock} that moves only when told to. `advance(ms)` runs the timers and resolves the sleeps that
 * fall due, in time order, with the clock set to each timer's time while it runs.
 */
export class ManualClock implements Clock {
  private current: number;
  private mono = 0;
  private seq = 0;
  private timers: Timer[] = [];

  constructor(startMs = Date.UTC(2026, 0, 1)) {
    this.current = startMs;
  }

  now(): number {
    return this.current;
  }

  monotonic(): number {
    return this.mono;
  }

  /** Number of timers and sleeps that have not fired. */
  get pendingTimers(): number {
    return this.timers.length;
  }

  sleep(ms: number, token?: CancellationToken): Promise<void> {
    return new Promise((resolve, reject) => {
      if (token?.isCancellationRequested) {
        reject(new CancelledError());
        return;
      }
      const subscription: { handle?: Disposable } = {};
      const timer = this.add(ms, () => {
        subscription.handle?.dispose();
        resolve();
      });
      subscription.handle = token?.onCancellationRequested(() => {
        this.remove(timer);
        subscription.handle?.dispose();
        reject(new CancelledError());
      });
    });
  }

  setTimer(callback: () => void, ms: number): Disposable {
    const timer = this.add(ms, callback);
    return toDisposable(() => this.remove(timer));
  }

  private add(ms: number, callback: () => void): Timer {
    const timer: Timer = { at: this.current + Math.max(0, ms), seq: this.seq++, callback };
    this.timers.push(timer);
    return timer;
  }

  private remove(timer: Timer): void {
    this.timers = this.timers.filter((t) => t !== timer);
  }

  /** Move time forward and run what falls due. Await it so promises resolved by timers settle. */
  async advance(ms: number): Promise<void> {
    const target = this.current + ms;
    for (;;) {
      const due = this.timers
        .filter((t) => t.at <= target)
        .sort((a, b) => a.at - b.at || a.seq - b.seq)[0];
      if (!due) break;
      this.remove(due);
      this.mono += due.at - this.current;
      this.current = due.at;
      due.callback();
      // Let promise continuations of the callback run before the next timer.
      await Promise.resolve();
      await Promise.resolve();
    }
    this.mono += target - this.current;
    this.current = target;
    await Promise.resolve();
  }

  /** Set the wall clock without running timers (a user changing the system time). */
  setWallClock(ms: number): void {
    this.current = ms;
  }
}
