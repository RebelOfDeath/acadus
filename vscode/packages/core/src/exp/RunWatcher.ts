import type { Clock } from '../contracts/clock';
import type { Operation } from '../contracts/progress';
import { serviceKey } from '../contracts/workspace';
import type { ExpRunSummary } from '../model/experiments';
import { RunState } from '../model/runRecord';
import type { AcadusExp, ExpResult } from './AcadusExpCli';
import { isSettledSummary, parseRunSummary } from './ExpModels';
import { getLong } from './jsonAccess';

/** How often a run is asked for its state: `initialMs`, growing by `factor` up to `maxMs`. Kotlin: `PollPolicy`. */
export interface PollPolicy {
  readonly initialMs: number;
  readonly maxMs: number;
  readonly factor: number;
  /** Consecutive polls that may fail (no answer) before the watch gives up. The run itself is left as it is. */
  readonly maxConsecutiveFailures: number;
  /**
   * The longest delay while the host cannot be reached (`host-unreachable`, `auth-failed`, `host-key`). Those polls do
   * not count as failures: the job keeps running on the host, so the watch keeps asking, slowly, until it answers or is
   * cancelled.
   */
  readonly connectionMaxMs: number;
  /** How long a run that was asked to cancel may stay active before the watch stops waiting. */
  readonly cancelGraceMs: number;
}

export const DEFAULT_POLL_POLICY: PollPolicy = Object.freeze({
  initialMs: 500,
  maxMs: 5_000,
  factor: 1.6,
  maxConsecutiveFailures: 30,
  connectionMaxMs: 30_000,
  cancelGraceMs: 90_000,
});

/** The policy with some fields replaced. */
export function pollPolicy(overrides: Partial<PollPolicy> = {}): PollPolicy {
  return { ...DEFAULT_POLL_POLICY, ...overrides };
}

/** The delay after `delayMs`: grown by the factor, at least the initial delay, at most the cap (the longer cap while the host cannot be reached). */
export function nextDelay(policy: PollPolicy, delayMs: number, connectionTrouble = false): number {
  const cap = connectionTrouble ? Math.max(policy.maxMs, policy.connectionMaxMs) : policy.maxMs;
  return Math.min(cap, Math.max(policy.initialMs, Math.trunc(delayMs * policy.factor)));
}

/** The policy the services use. Tests register a fast one through `createExpRegistration`. */
export const PollPolicyKey = serviceKey<PollPolicy>('acadus.exp.pollPolicy');

/** What a watch saw: the last summary (`null` if no poll ever answered), the text of both streams, and why it stopped early, if it did. */
export interface Watched {
  readonly summary: ExpRunSummary | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly cancelRequested: boolean;
  /** Set when the watch stopped without the run settling: acadus-exp stopped answering. */
  readonly lostContact?: string | undefined;
}

/** The codes of a command that could not reach the host of a remote target (`docs/agents/exp/remote.md`); the job is untouched. */
export const CONNECTION_CODES: ReadonlySet<string> = new Set([
  'host-unreachable',
  'auth-failed',
  'host-key',
]);

/** Each log read asks for this many bytes. */
export const LOG_CHUNK = 65_536;
/** One watcher command may take this long (the default of any other command is 60 s). */
export const WATCH_COMMAND_TIMEOUT_MS = 120_000;

export interface WatchHandlers {
  /** Each change of state, once. */
  onState?: (summary: ExpRunSummary) => void;
  /** Each piece of log text as it is read. */
  onOutput?: (stream: 'stdout' | 'stderr', text: string) => void;
  /** A notice for the person (`undefined` clears it). */
  onNotice?: (notice: string | undefined) => void;
}

/**
 * Follows one acadus-exp run until it settles: polls `status RUN` with a growing delay, reads the logs with
 * `logs RUN --offset`, and sends `cancel RUN` once when the operation is cancelled. The run keeps going when the watch
 * gives up (the IDE closes, acadus-exp stops answering): its handle is in `.acadus/jobs/`, and the run monitor picks it up
 * again. Kotlin: `RunWatcher`.
 */
export class RunWatcher {
  constructor(
    private readonly cli: AcadusExp,
    private readonly executable: string,
    private readonly clock: Clock,
    private readonly policy: PollPolicy,
    /** The project the run belongs to (`--project`); default the workspace folder. */
    private readonly root?: string,
    /**
     * Asked before the one `cancel` is sent. A closing workspace answers no: a detached run is meant to outlive the
     * window, and the next activation follows it again.
     */
    private readonly mayCancel: () => boolean = () => true,
  ) {}

  private command(args: string[]): Promise<ExpResult> {
    // No token: a cancelled operation must not kill the `cancel` and `status` calls that follow it.
    return this.cli.run(this.executable, args, {
      timeoutMs: WATCH_COMMAND_TIMEOUT_MS,
      ...(this.root !== undefined ? { root: this.root } : {}),
    });
  }

  /** Waits for `runId` to settle (`finished`, `failed`, `cancelled`, or `lost`). */
  async await(runId: string, operation: Operation, handlers: WatchHandlers = {}): Promise<Watched> {
    const { token } = operation;
    let out = '';
    let err = '';
    let outOffset = 0;
    let errOffset = 0;
    let delay = this.policy.initialMs;
    let failures = 0;
    let cancelSent = false;
    let cancelSentAt = 0;
    let last: ExpRunSummary | null = null;
    let lastState: string | null = null;
    let connectionTroubleShown = false;
    const watched = (lostContact?: string): Watched => ({
      summary: last,
      stdout: out,
      stderr: err,
      cancelRequested: cancelSent,
      lostContact,
    });

    const drain = async (stderr: boolean): Promise<void> => {
      for (;;) {
        const offset = stderr ? errOffset : outOffset;
        const args = ['logs', runId];
        if (stderr) args.push('--stderr');
        args.push('--offset', String(offset), '--limit', String(LOG_CHUNK));
        const r = await this.command(args);
        if (!r.ok) return;
        const text = r.string('text') ?? '';
        const bytes = Buffer.byteLength(text, 'utf8');
        const next = getLong(r.json, 'next_offset') ?? offset + bytes;
        if (text.length === 0 || next <= offset) return;
        if (stderr) {
          errOffset = next;
          err += text;
        } else {
          outOffset = next;
          out += text;
        }
        handlers.onOutput?.(stderr ? 'stderr' : 'stdout', text);
        if (bytes < LOG_CHUNK) return;
      }
    };

    for (;;) {
      // The token is checked first, so a cancel during a sleep is sent at once.
      if (token.isCancellationRequested && !cancelSent) {
        // A closing window stops watching and leaves the run going.
        if (!this.mayCancel()) return watched();
        cancelSent = true;
        cancelSentAt = this.clock.now();
        await this.command(['cancel', runId]);
      }
      const status = await this.command(['status', runId]);
      const json = status.json;
      if (json !== null && status.code === 'run-not-found') {
        return watched(status.failureMessage());
      }
      // A run summary has a state; a failure line without one is a failed poll.
      const summary =
        json !== null && typeof json['state'] === 'string' ? parseRunSummary(json) : null;
      let connectionTrouble = false;
      if (summary === null) {
        const code = status.code;
        if (code !== null && CONNECTION_CODES.has(code)) {
          // The host cannot be reached; the job keeps running there. Keep asking, and do not give up on the run.
          connectionTrouble = true;
          handlers.onNotice?.(
            `Connection problem (${code}), the job is still running. Trying again.`,
          );
          if (cancelSent && this.clock.now() - cancelSentAt > this.policy.cancelGraceMs) {
            return {
              ...watched(`the host could not be reached to confirm the cancel (${code})`),
              cancelRequested: true,
            };
          }
        } else {
          failures++;
          if (failures >= this.policy.maxConsecutiveFailures)
            return watched(status.failureMessage());
        }
      } else {
        if (connectionTroubleShown) handlers.onNotice?.(undefined);
        connectionTroubleShown = false;
        failures = 0;
        last = summary;
        if (summary.state !== lastState) {
          lastState = summary.state;
          handlers.onState?.(summary);
        }
        await drain(false);
        await drain(true);
        if (isSettledSummary(summary)) return watched();
        if (cancelSent && this.clock.now() - cancelSentAt > this.policy.cancelGraceMs) {
          return {
            ...watched('the run did not stop after it was asked to cancel'),
            cancelRequested: true,
          };
        }
      }
      if (connectionTrouble) connectionTroubleShown = true;
      await this.sleep(delay, token, cancelSent);
      delay = nextDelay(this.policy, delay, connectionTrouble);
    }
  }

  /**
   * Waits `delayMs`. Until a cancel was sent, the token ends the wait (the loop then sends the cancel at once); after
   * that the wait runs to its end, so the run is asked about again at the usual pace.
   */
  private async sleep(
    delayMs: number,
    token: Operation['token'],
    cancelSent: boolean,
  ): Promise<void> {
    try {
      await this.clock.sleep(delayMs, cancelSent ? undefined : token);
    } catch {
      // Cancelled while waiting: the next round sends the cancel.
    }
  }
}

/** The state of a settled summary as the lifecycle names it; used by the views and notifications. Kotlin: `describeState`. */
export function describeState(state: string | null | undefined): string {
  switch (state) {
    case RunState.FINISHED:
    case RunState.FAILED:
    case RunState.CANCELLED:
    case RunState.LOST:
    case RunState.RUNNING:
    case RunState.QUEUED:
      return state;
    default:
      return state ?? 'unknown';
  }
}
