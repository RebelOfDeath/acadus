import { type Clock } from '../contracts/clock';
import type { Operation } from '../contracts/progress';
import type { ProducerRunner, RunRequest } from '../contracts/services';
import type { AcadusWorkspace } from '../contracts/workspace';
import { ACADUS_EXP_MISSING, type ExecutionResult } from '../model/execution';
import { RunState } from '../model/runRecord';
import { ACADUS_EXP_INSTALL_COMMAND, AcadusExpKey } from './AcadusExpCli';
import { isLocalTarget, isSettledSummary, parseRunSummary } from './ExpModels';
import { getString } from './jsonAccess';
import { lastLogLine, readRunLog } from './RunLogs';
import { RunMonitorKey } from './RunMonitorService';
import { PollPolicyKey, RunWatcher, type Watched } from './RunWatcher';
import { parseTargetList } from './TargetCatalog';

/** The text of the result when acadus-exp is the selected runner and none was found. Kotlin: `AcadusExpRunner.MISSING_MESSAGE`. */
export const MISSING_MESSAGE =
  'acadus-exp is the selected runner, but no acadus-exp executable was found. ' +
  `Install it (${ACADUS_EXP_INSTALL_COMMAND}) or choose the built-in runner in the Acadus settings (acadus.runner.kind).`;

/** The result of a run that did not start because acadus-exp is missing. Kotlin: `AcadusExpRunner.missing()`. */
export function missingResult(): ExecutionResult {
  return {
    exitCode: 1,
    stdout: '',
    stderr: MISSING_MESSAGE,
    durationMs: 0,
    runner: 'acadus-exp',
    failureCode: ACADUS_EXP_MISSING,
  };
}

/** A run that was ended by the person before acadus-exp gave a run id. */
const CANCELLED_TEXT = 'Cancelled';
const START_TIMEOUT_MS = 15 * 60 * 1000;

/**
 * Maps the end of a watch to the result propagation reads. `finished` is exit code 0; a failed run keeps its exit code
 * (1 when the record has none); a cancelled run is `cancelled`; a lost run, or a watch that lost contact, is a failure that
 * says so and leaves the run as acadus-exp has it. Kotlin: `AcadusExpRunner.toResult`.
 */
export async function toExecutionResult(
  fs: Parameters<typeof readRunLog>[0],
  root: string,
  watched: Watched,
  elapsedMs: number,
): Promise<ExecutionResult> {
  const s = watched.summary;
  const runner = 'acadus-exp';
  if (s === null) {
    return {
      exitCode: 1,
      stdout: watched.stdout,
      stderr: watched.lostContact ?? 'acadus-exp gave no answer for the run',
      durationMs: elapsedMs,
      runner,
      failureCode: 'no-answer',
    };
  }
  const outLog = await readRunLog(fs, root, s.stdoutFile);
  const errLog = await readRunLog(fs, root, s.stderrFile);
  const stdout = outLog?.text ?? watched.stdout;
  let stderr = errLog?.text ?? watched.stderr;
  const duration = s.durationMs ?? elapsedMs;
  const blankStderr = stderr.trim().length === 0;
  let note: string | undefined;
  if (watched.lostContact !== undefined && !isSettledSummary(s)) {
    note = `Lost contact with run ${s.runId}: ${watched.lostContact}. The run was left as it is; Refresh status in the Runs tab shows where it stands.`;
  } else if (s.state === RunState.LOST) {
    note = `Run ${s.runId} is lost: its job is gone without a result.`;
  } else if (s.state === RunState.FAILED && blankStderr) {
    note = s.reason ?? `Run ${s.runId} failed.`;
  }
  if (note !== undefined) stderr = blankStderr ? note : `${stderr}\n${note}`;
  const exit =
    s.state === RunState.FINISHED ? 0 : s.exitCode !== null && s.exitCode !== 0 ? s.exitCode : 1;
  return {
    exitCode: exit,
    stdout,
    stderr,
    durationMs: duration,
    stdoutFilePath: outLog?.file ?? null,
    stderrFilePath: errLog?.file ?? null,
    timedOut: s.timedOut,
    cancelled: s.state === RunState.CANCELLED || (s.cancelled && s.state !== RunState.FINISHED),
    runId: s.runId,
    runner,
    state: s.state,
    failureCode: s.state === RunState.LOST ? 'lost' : null,
  };
}

/**
 * Runs a producer with acadus-exp: `acadus-exp -q run PRODUCER --detach`, then {@link RunWatcher} polls `status` and
 * streams `logs` until the run settles, and the final summary and the log files become the {@link ExecutionResult} that
 * propagation expects. The run record is acadus-exp's own, in `.acadus/runs/`. Cancelling the operation sends `cancel`.
 * When acadus-exp is not found nothing is run: the result carries {@link ACADUS_EXP_MISSING} and the caller says so.
 * Kotlin: `adapters/exp/AcadusExpRunner.kt`.
 */
export class AcadusExpRunner implements ProducerRunner {
  readonly id = 'acadus-exp';

  /** `rootOverride` is a worktree the run belongs to (the implementation smoke runs); default the workspace folder. */
  constructor(
    private readonly workspace: AcadusWorkspace,
    private readonly rootOverride?: string,
  ) {}

  private get root(): string {
    return this.rootOverride ?? this.workspace.root;
  }

  private get clock(): Clock {
    return this.workspace.platform.clock;
  }

  async run(request: RunRequest, operation: Operation): Promise<ExecutionResult> {
    const { producer } = request;
    const cli = this.workspace.get(AcadusExpKey);
    const root = this.root;
    const exe = await cli.resolve();
    if (exe === undefined) return missingResult();
    const { progress, token } = operation;
    progress.report({ message: `Running ${producer.id} with acadus-exp...` });
    const started = this.clock.now();
    const args = ['run', producer.id, '--detach'];
    if (request.target !== undefined && request.target !== null)
      args.push('--target', request.target);
    for (const name of Object.keys(request.params ?? {}).sort(byCodeUnit)) {
      args.push('--param', `${name}=${(request.params ?? {})[name] ?? ''}`);
    }
    if (request.seed !== undefined && request.seed !== null)
      args.push('--seed', String(request.seed));
    const timeout = await this.executionTimeoutFor(exe.path, request);
    if (timeout !== undefined) args.push('--timeout', String(timeout));
    // `--detach` returns once the job has started; the first run of an environment may install it first.
    const begun = await cli.run(exe.path, args, {
      timeoutMs: START_TIMEOUT_MS,
      token,
      root: this.rootOverride,
    });
    const json = begun.json;
    const summary =
      json !== null && getString(json, 'run_id') !== null ? parseRunSummary(json) : null;
    if (summary?.runId === undefined || summary.runId === null) {
      if (token.isCancellationRequested) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: CANCELLED_TEXT,
          durationMs: this.clock.now() - started,
          cancelled: true,
          runner: this.id,
        };
      }
      // No run exists: an unknown producer or target, a held lock, a missing script, no answer at all.
      const code = begun.code;
      return {
        exitCode: 1,
        stdout: '',
        stderr: begun.failureMessage() + (code !== null ? ` (${code})` : ''),
        durationMs: this.clock.now() - started,
        runner: this.id,
        failureCode: code ?? 'no-answer',
      };
    }
    const runId = summary.runId;
    const monitor = this.workspace.get(RunMonitorKey);
    monitor.track(runId);
    const events = this.workspace.platform.events;
    const producerId = summary.producerId ?? producer.id;
    try {
      events.emit('runStarted', { runId, producerId, runner: this.id });
      events.emit('runsChanged');
      let watched: Watched;
      if (isSettledSummary(summary)) {
        watched = { summary, stdout: '', stderr: '', cancelRequested: false };
      } else {
        const watcher = new RunWatcher(
          cli,
          exe.path,
          this.clock,
          this.workspace.get(PollPolicyKey),
          this.rootOverride,
          () => !this.workspace.isDisposed,
        );
        watched = await watcher.await(runId, operation, {
          onState: (s) => {
            events.emit('runProgress', { runId, producerId, state: s.state ?? 'unknown' });
            events.emit('runsChanged');
          },
          onOutput: (_stream, text) => {
            const line = lastLogLine(text);
            if (line !== undefined) progress.report({ detail: line });
          },
          onNotice: (notice) => progress.report({ detail: notice ?? '' }),
        });
      }
      events.emit('runsChanged');
      const result = await toExecutionResult(
        this.workspace.platform.fs,
        root,
        watched,
        this.clock.now() - started,
      );
      const final = watched.summary?.state;
      if (final !== undefined && final !== null && isSettledSummary({ state: final })) {
        events.emit('runFinished', { runId, producerId, state: final, exitCode: result.exitCode });
      }
      return result;
    } finally {
      monitor.untrack(runId);
    }
  }

  /**
   * The execution timeout (settings) as `--timeout`, for a target that runs on this machine. A run that waits in a cluster
   * queue for hours is not a hang, so a remote target gets none. A failing `targets list` means none.
   */
  private async executionTimeoutFor(
    executable: string,
    request: RunRequest,
  ): Promise<number | undefined> {
    const seconds = this.workspace.platform.settings.get('acadus.execution.timeoutSeconds');
    if (!(seconds > 0)) return undefined;
    const cli = this.workspace.get(AcadusExpKey);
    const list = parseTargetList(
      await cli.run(executable, ['targets', 'list'], { root: this.rootOverride }),
    );
    if (list.error !== undefined && list.error !== null) return undefined;
    const name = request.target ?? request.producer.target ?? list.default;
    const target =
      name === null || name === undefined
        ? list.targets.find((t) => t.implicit)
        : list.targets.find((t) => t.name === name);
    return target !== undefined && isLocalTarget(target) ? seconds : undefined;
  }
}

function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
