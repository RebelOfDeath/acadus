import type { AgentHandle } from '../contracts/agents';
import type { CancellationToken } from '../contracts/cancellation';
import type { Disposable } from '../contracts/disposable';
import type { AgentEvent, AgentResult, AgentStatus } from '../model/agents';
import { agentMessages } from './messages';

/** How long to wait for an engine to finish after the job was stopped. Kotlin: `GRACE_MS`. */
export const STOP_GRACE_MS = 5_000;

export interface CompletableAgentHandleOptions {
  /** Test hook: the grace period after a stop. Default 5000. */
  graceMs?: number;
}

/**
 * The {@link AgentHandle} every engine can build on. The engine calls {@link emit} while the job runs and
 * {@link complete} once, and registers what stops its work with {@link onCancel}. Waiting, timeouts and
 * cancellation are implemented here once, so engines behave the same way. Kotlin: `CompletableAgentHandle`.
 *
 * Differences from Kotlin: `wait` is event driven instead of polling every 100 ms.
 */
export class CompletableAgentHandle implements AgentHandle {
  private readonly events: AgentEvent[] = [];
  private readonly listeners = new Set<(event: AgentEvent) => void>();
  private cancelRequested = false;
  private cancelHook: (() => void) | undefined;
  private stop: AgentStatus | null = null;
  private done = false;
  private resolveResult!: (result: AgentResult) => void;
  private readonly result: Promise<AgentResult>;
  private readonly graceMs: number;

  constructor(
    readonly jobId: string,
    options: CompletableAgentHandleOptions = {},
  ) {
    this.graceMs = options.graceMs ?? STOP_GRACE_MS;
    this.result = new Promise<AgentResult>((resolve) => {
      this.resolveResult = resolve;
    });
  }

  /** True once {@link complete} was called. */
  get isComplete(): boolean {
    return this.done;
  }

  /** True once {@link cancel} was called. */
  get isCancelRequested(): boolean {
    return this.cancelRequested;
  }

  /** Records `event` and passes it to every listener. A listener that throws is skipped. */
  emit(event: AgentEvent): void {
    this.events.push(event);
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        // one failing listener does not stop the others
      }
    }
  }

  /** Ends the job. Only the first call counts. */
  complete(result: AgentResult): void {
    if (this.done) return;
    this.done = true;
    this.resolveResult(result);
  }

  /** Sets what {@link cancel} does. If a cancel was already requested the hook runs now. */
  onCancel(hook: () => void): void {
    this.cancelHook = hook;
    if (this.cancelRequested) this.runHook(hook);
  }

  addListener(listener: (event: AgentEvent) => void): Disposable {
    this.listeners.add(listener);
    for (const event of [...this.events]) {
      try {
        listener(event);
      } catch {
        // see emit
      }
    }
    return { dispose: () => void this.listeners.delete(listener) };
  }

  cancel(): void {
    this.stop ??= 'cancelled';
    if (this.cancelRequested) return;
    this.cancelRequested = true;
    if (this.cancelHook) this.runHook(this.cancelHook);
  }

  private runHook(hook: () => void): void {
    try {
      hook();
    } catch {
      // a failing hook must not break the caller of cancel
    }
  }

  wait(
    options: { token?: CancellationToken; timeoutMs?: number | null } = {},
  ): Promise<AgentResult> {
    const { token } = options;
    const timeoutMs = options.timeoutMs ?? null;
    return new Promise<AgentResult>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let graceTimer: ReturnType<typeof setTimeout> | undefined;
      let subscription: Disposable | undefined;
      let stopping = false;

      const finish = (result: AgentResult): void => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (graceTimer) clearTimeout(graceTimer);
        subscription?.dispose();
        resolve(this.applyStop(result, timeoutMs));
      };

      const stopAndCollect = (reason: AgentStatus): void => {
        if (settled || stopping) return;
        stopping = true;
        this.stop = reason;
        this.cancel();
        graceTimer = setTimeout(() => finish({ status: 'failed', text: '' }), this.graceMs);
        void this.result.then(finish);
      };

      void this.result.then(finish);
      if (token) {
        if (token.isCancellationRequested) stopAndCollect('cancelled');
        else subscription = token.onCancellationRequested(() => stopAndCollect('cancelled'));
      }
      if (timeoutMs !== null && !settled) {
        timer = setTimeout(() => stopAndCollect('timed_out'), Math.max(0, timeoutMs));
      }
    });
  }

  /** A job that did not succeed after we stopped it ended because we stopped it, whatever the engine saw. */
  private applyStop(result: AgentResult, timeoutMs: number | null): AgentResult {
    const reason = this.stop;
    if (reason === null || result.status === 'succeeded') return result;
    const error =
      reason === 'timed_out'
        ? agentMessages.timedOut(Math.trunc((timeoutMs ?? 0) / 1000))
        : agentMessages.cancelled;
    return { ...result, status: reason, error };
  }
}
