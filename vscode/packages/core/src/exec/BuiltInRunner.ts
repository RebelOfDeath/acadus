import path from 'node:path';
import { CancelledError } from '../contracts/cancellation';
import type { Operation } from '../contracts/progress';
import type { ProducerRunner, RunRequest } from '../contracts/services';
import type { AcadusWorkspace } from '../contracts/workspace';
import type { ExecutionResult } from '../model/execution';
import { producerRunKind, producerRunsOnBuiltIn } from '../model/provenance';
import { RUNNER_BUILT_IN, RunState, type RunRecord } from '../model/runRecord';
import {
  finishedRecord,
  interruptedRecord,
  runningRecord,
  type RunOutcome,
} from '../records/BuiltInRun';
import { RunRecordStoreKey } from '../records/RunRecordStore';
import { FingerprintDetailsKey } from '../runformat/FingerprintService';
import { RunFingerprinterKey } from '../runformat/RunFingerprinter';
import { resolveProjectInterpreter } from './interpreter';
import { acquireLock, producerLockKey } from './producerLocks';
import { logPaths, type ProcessLauncher } from './ProcessLauncher';

/** Read by acadus-exp's artifact helper (`acadus_exp.artifact`) to find the project's `.acadus/` directory. */
const PROJECT_ROOT_ENV = 'ACADUS_PROJECT_ROOT';

/** The display names of the interpreted run kinds, for the refusal message. Kotlin: `ScriptLanguage.displayName`. */
const INTERPRETED_LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  r: 'R',
  julia: 'Julia',
  matlab: 'MATLAB',
  octave: 'Octave',
  stata: 'Stata',
};

const RUNNER_HINT = 'Select acadus-exp as the runner in the Acadus settings (acadus.runner.kind).';

function refusal(message: string): ExecutionResult {
  return {
    exitCode: 1,
    stdout: '',
    stderr: message,
    durationMs: 0,
    runner: RUNNER_BUILT_IN,
    failureCode: 'not-supported',
  };
}

function failure(message: string): ExecutionResult {
  return { exitCode: 1, stdout: '', stderr: message, durationMs: 0 };
}

/**
 * The plugin's own local runner. Runs the producer's script with its declared `args`, `env`, and `cwd`, under the producer's
 * own interpreter when it names one and otherwise the one the interpreter locator finds. A producer that is not a Python
 * script, and a request with parameters or a seed, are refused with a message that points to acadus-exp. The record is
 * written before the process starts (`running`), and replaced when it ends, so a run the editor did not live to finish
 * shows what was going on. Kotlin: `ExecutionService.runBuiltIn` and `BuiltInRunner` (RUN-04 to RUN-09, XC-43).
 */
export class BuiltInRunner implements ProducerRunner {
  readonly id = RUNNER_BUILT_IN;

  constructor(
    private readonly workspace: AcadusWorkspace,
    private readonly launcher: ProcessLauncher,
  ) {}

  async run(request: RunRequest, operation: Operation): Promise<ExecutionResult> {
    const { producer } = request;
    if (!producerRunsOnBuiltIn(producer)) {
      const kind = producerRunKind(producer);
      const language = INTERPRETED_LANGUAGE_NAMES[kind];
      const what =
        language === undefined ? `a ${kind} command` : `a ${language} script (kind ${kind})`;
      return refusal(
        `The built-in runner runs Python scripts only, and '${producer.id}' runs ${what}. ${RUNNER_HINT}`,
      );
    }
    if (Object.keys(request.params ?? {}).length > 0 || (request.seed ?? null) !== null) {
      return refusal(`The built-in runner does not take parameters or a seed. ${RUNNER_HINT}`);
    }
    const { fs, settings, clock, env } = this.workspace.platform;
    const root = this.workspace.root;
    let interpreter: string;
    if (producer.interpreter !== 'project') {
      // A relative path is the project's, not the editor's working directory.
      const declared = path.resolve(root, producer.interpreter);
      if ((await fs.stat(declared)) === undefined) {
        return failure(`Interpreter not found: ${producer.interpreter}`);
      }
      interpreter = declared;
    } else {
      const resolved = await resolveProjectInterpreter(this.workspace, producer);
      if (resolved === undefined) return failure('No Python interpreter configured');
      interpreter = resolved;
    }

    const timeoutMs = settings.get('acadus.execution.timeoutSeconds') * 1000;
    const workDir =
      producer.cwd !== undefined && producer.cwd !== null && producer.cwd.trim() !== ''
        ? path.join(root, producer.cwd)
        : root;
    // `script` is relative to the project root, which isn't the working directory when `cwd` is set. Register Producer
    // stores an absolute path for a script outside the project.
    const scriptFile = path.isAbsolute(producer.script)
      ? producer.script
      : path.join(root, producer.script);
    const command = [interpreter, scriptFile, ...producer.args];

    operation.progress.report({ message: `Running ${producer.script}...` });

    // One run of a producer at a time: two at once would read each other's half-written outputs.
    const release = await acquireLock(producerLockKey(root, producer.id));
    const store = this.workspace.get(RunRecordStoreKey);
    let claimed: string | undefined;
    let running: RunRecord | undefined;
    try {
      const startedAtMs = clock.now();
      // The run's id is claimed before the process starts, so a second window or acadus-exp cannot take the same name.
      const runId = await store.claimRunId(producer.id, startedAtMs);
      claimed = runId;
      const fingerprints = this.workspace.get(FingerprintDetailsKey);
      const environment = await fingerprints.environmentIdentity(interpreter);
      const hostName = env.hostname.trim() !== '' ? env.hostname : undefined;
      running = runningRecord({
        producer,
        runId,
        startedAt: startedAtMs,
        environment,
        command,
        cwd: workDir,
        ...(hostName !== undefined ? { hostName } : {}),
      });
      // The record says `running` from the moment the process starts, so a reader (and a run the editor did not live to
      // finish) shows what was going on.
      await store.write(runId, running);

      // The streams go straight into the log files: their bytes are exactly what the command wrote, which is what the
      // record's hashes are of.
      const logs = logPaths(store.runsDir(), runId);
      const launched = await this.launcher.run({
        argv: command,
        cwd: workDir,
        env: { ...producer.env, [PROJECT_ROOT_ENV]: root },
        stdoutFile: logs.out,
        stderrFile: logs.err,
        timeoutMs,
        token: operation.token,
      });
      if (launched.startError !== undefined) throw new Error(launched.startError.message);
      const endedAtMs = clock.now();

      const out = await readIfPresent(fs, logs.out);
      const err = await readIfPresent(fs, logs.err);
      // An empty log is removed, and the record names only a stream that has bytes.
      if (out.length === 0) await fs.remove(logs.out, { force: true });
      if (err.length === 0) await fs.remove(logs.err, { force: true });

      // A run that was cancelled is fingerprinted anyway (the record keeps what the files were), so its own cancellation
      // must not interrupt the fingerprint; a cancel that comes later does.
      const fingerprint = await this.workspace
        .get(RunFingerprinterKey)
        .afterRun(producer, startedAtMs, environment, launched.cancelled ? undefined : operation);
      const outcome: RunOutcome = {
        exitCode: launched.recordedExitCode,
        timedOut: launched.timedOut,
        cancelled: launched.cancelled,
        endedAt: endedAtMs,
        stdout: out,
        stderr: err,
        fingerprint,
      };
      const finished = finishedRecord(running, outcome);
      running = undefined;
      try {
        await store.write(runId, finished);
      } catch (error) {
        this.workspace.platform.log.warn(
          `The record of run ${runId} could not be written: ${String(error)}`,
        );
      }
      return {
        exitCode: launched.recordedExitCode,
        stdout: Buffer.from(out).toString('utf8'),
        stderr: Buffer.from(err).toString('utf8'),
        durationMs: endedAtMs - startedAtMs,
        stdoutFilePath: out.length > 0 ? logs.out : null,
        stderrFilePath: err.length > 0 ? logs.err : null,
        timedOut: launched.timedOut,
        cancelled: launched.cancelled,
        runId,
        runner: RUNNER_BUILT_IN,
      };
    } catch (error) {
      if (error instanceof CancelledError) {
        await this.failRunning(store.runsDir(), running, RunState.CANCELLED);
        throw error;
      }
      await this.failRunning(store.runsDir(), running, RunState.FAILED);
      return failure(`Execution failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      // A placeholder nothing was written to (the run died first) is removed; readers skip empty ones meanwhile.
      if (claimed !== undefined) await store.releaseClaim(claimed).catch(() => undefined);
      release();
    }
  }

  /**
   * A run that did not get to write its final record (the command could not start, or the run was interrupted) ends `failed`
   * or `cancelled` with what the `running` record already says, so that no record stays `running` for a run that is over.
   * Best effort. Kotlin: `failRunning`.
   */
  private async failRunning(
    runsDir: string,
    running: RunRecord | undefined,
    state: 'failed' | 'cancelled',
  ): Promise<void> {
    if (running === undefined) return;
    const { fs, clock } = this.workspace.platform;
    try {
      const ended = interruptedRecord(running, state, clock.now());
      await this.workspace.get(RunRecordStoreKey).write(running.run_id, ended);
      // The streams of a run that never ran are empty or partial; the record does not point at them.
      for (const ext of ['out', 'err']) {
        const file = path.join(runsDir, `${running.run_id}.${ext}`);
        const stat = await fs.stat(file);
        if (stat !== undefined && stat.size === 0) await fs.remove(file, { force: true });
      }
    } catch (error) {
      this.workspace.platform.log.warn(
        `Could not close the record of ${running.run_id}: ${String(error)}`,
      );
    }
  }
}

async function readIfPresent(
  fs: { readFile(path: string): Promise<Uint8Array> },
  file: string,
): Promise<Uint8Array> {
  try {
    return await fs.readFile(file);
  } catch {
    return new Uint8Array();
  }
}
