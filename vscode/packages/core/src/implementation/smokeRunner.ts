import path from 'node:path';
import type { AcadusWorkspace } from '../contracts/workspace';
import type { Operation } from '../contracts/progress';
import { resolveSettings } from '../contracts/resolveSettings';
import type { SettingKey, SettingValue } from '../contracts/settingsRegistry';
import { producerRunKind, producerRunsOnBuiltIn, type Producer } from '../model/provenance';
import type { SmokeConfig } from '../model/implementation';
import { SmokeBackendsKey } from './seams';

/** How the smoke run ended: whether it passed, the run's id when one was created, and a line for the record. Kotlin: `SmokeResult`. */
export interface SmokeResult {
  passed: boolean;
  runId: string | null;
  message: string | null;
}

/**
 * Runs the plan's smoke configuration in the implementation's worktree. Tests replace it with a fake; the
 * default ({@link RunnerSmokeRunner}) runs the producer through the selected runner. Kotlin: `SmokeRunner`.
 */
export interface SmokeRunner {
  run(
    worktree: string,
    producer: Producer,
    smoke: SmokeConfig,
    operation: Operation,
  ): Promise<SmokeResult>;
}

/** The environment variable that tells a script where its project is. Kotlin: `ExecutionService.PROJECT_ROOT_ENV`. */
export const PROJECT_ROOT_ENV = 'ACADUS_PROJECT_ROOT';

const RUNNER_HINT = 'Select acadus-exp as the runner in the Acadus settings (acadus.runner.kind)';

function lastNonBlankLine(text: string): string | undefined {
  const lines = text.split(/\r\n|\n|\r/).filter((line) => line.trim().length > 0);
  return lines[lines.length - 1];
}

function describe(runId: string | null, reason: string): string {
  const last = lastNonBlankLine(reason.trim()) ?? '';
  return `${runId !== null ? `run ${runId}: ` : ''}${last.slice(0, 500)}`;
}

/**
 * Runs the smoke configuration the way the workspace's runner setting says, on the worktree.
 *
 * - acadus-exp: a runner rooted at the worktree, on the plan's target (or the producer's, or acadus-exp's
 *   default) and with the plan's parameters. The message is the run id.
 * - built-in: Python scripts only, no parameters, no seed. A configuration it cannot run is a failed check with
 *   the reason, never a crash. The script runs with the project's interpreter (or `python3`) and
 *   `ACADUS_PROJECT_ROOT` set to the worktree, so a script that uses `acadus_exp.artifact` writes its record
 *   under the worktree; the message names that record's run id when there is one. This run keeps no
 *   fingerprinted record of its own.
 *
 * The runner never changes on its own: a missing acadus-exp fails the check and says so.
 * Kotlin: `RunnerSmokeRunner`.
 */
export class RunnerSmokeRunner implements SmokeRunner {
  constructor(private readonly workspace: AcadusWorkspace) {}

  async run(
    worktree: string,
    producer: Producer,
    smoke: SmokeConfig,
    operation: Operation,
  ): Promise<SmokeResult> {
    const backends = this.workspace.tryGet(SmokeBackendsKey);
    const kind = backends?.runnerKind() ?? this.settings().runner;
    if (kind === 'built-in') return this.builtIn(worktree, producer, smoke, operation);
    const runner = backends?.acadusExpRunner(worktree);
    if (!runner) {
      return {
        passed: false,
        runId: null,
        message: 'The acadus-exp runner is not available, so the smoke run was not started.',
      };
    }
    const result = await runner.run(
      { producer, target: smoke.target ?? null, params: smoke.params },
      operation,
    );
    const runId = result.runId ?? null;
    const ok =
      result.exitCode === 0 &&
      result.cancelled !== true &&
      result.timedOut !== true &&
      (result.failureCode === undefined || result.failureCode === null);
    if (ok) return { passed: true, runId, message: runId ?? 'acadus-exp' };
    const reason =
      result.stderr.trim().length > 0
        ? result.stderr
        : (result.failureCode ?? `exit code ${result.exitCode}`);
    return { passed: false, runId, message: describe(runId, reason) };
  }

  private settings() {
    const settings = this.workspace.platform.settings;
    return resolveSettings(<K extends SettingKey>(key: K): SettingValue<K> => settings.get(key));
  }

  private async builtIn(
    worktree: string,
    producer: Producer,
    smoke: SmokeConfig,
    operation: Operation,
  ): Promise<SmokeResult> {
    const { fs, process, clock } = this.workspace.platform;
    if (!producerRunsOnBuiltIn(producer)) {
      return {
        passed: false,
        runId: null,
        message: `The built-in runner runs Python scripts only, and '${producer.id}' runs a ${producerRunKind(producer)} command. ${RUNNER_HINT}.`,
      };
    }
    const paramKeys = Object.keys(smoke.params);
    if (paramKeys.length > 0) {
      return {
        passed: false,
        runId: null,
        message: `The built-in runner does not take parameters, and the plan's smoke configuration has ${paramKeys.join(', ')}. ${RUNNER_HINT}, or remove the parameters from the plan.`,
      };
    }
    const interpreter = await this.interpreterFor(producer);
    if (interpreter === undefined) {
      return {
        passed: false,
        runId: null,
        message: 'No Python interpreter was found for the built-in runner.',
      };
    }
    const script = path.isAbsolute(producer.script)
      ? producer.script
      : path.join(worktree, producer.script);
    if ((await fs.stat(script))?.type !== 'file') {
      return {
        passed: false,
        runId: null,
        message: `The script ${producer.script} of '${producer.id}' does not exist in the worktree.`,
      };
    }
    const workDir =
      producer.cwd !== undefined && producer.cwd !== null && producer.cwd.trim().length > 0
        ? path.join(worktree, producer.cwd)
        : worktree;
    const startedAt = clock.now();
    const limitMs = this.settings().executionTimeoutSeconds * 1000;
    const result = await process.run({
      argv: [interpreter, script, ...producer.args],
      cwd: workDir,
      env: { ...producer.env, [PROJECT_ROOT_ENV]: worktree },
      timeoutMs: limitMs,
      token: operation.token,
    });
    if (result.startError) {
      return {
        passed: false,
        runId: null,
        message: `The smoke run could not start: ${result.startError.message}`,
      };
    }
    const runId = await this.newestRunRecord(worktree, producer.id, startedAt);
    if (result.cancelled) return { passed: false, runId, message: 'The smoke run was cancelled.' };
    if (result.timedOut) {
      return {
        passed: false,
        runId,
        message: `The smoke run did not finish in ${limitMs / 1000} s (the execution timeout).`,
      };
    }
    if (result.exitCode === 0) {
      return {
        passed: true,
        runId,
        message: runId ?? 'built-in runner, exit code 0, no run record',
      };
    }
    const reason =
      lastNonBlankLine(result.stderr.trim()) ??
      `exit code ${result.exitCode ?? result.signal ?? 'unknown'}`;
    return { passed: false, runId, message: describe(runId, reason) };
  }

  /** The producer's own interpreter when it names a file that exists, else the project's, else `python3` or `python`. */
  private async interpreterFor(producer: Producer): Promise<string | undefined> {
    const { fs, process } = this.workspace.platform;
    let chosen: string | undefined;
    if (producer.interpreter !== 'project') {
      chosen = (await fs.stat(producer.interpreter)) ? producer.interpreter : undefined;
    } else {
      chosen = await this.workspace.tryGet(SmokeBackendsKey)?.projectInterpreter(producer);
    }
    if (chosen !== undefined) return chosen;
    for (const name of ['python3', 'python']) {
      const probe = await process.run({ argv: [name, '--version'], timeoutMs: 20_000 });
      if (probe.startError === undefined && probe.exitCode === 0) return name;
    }
    return undefined;
  }

  /** The newest `.acadus/runs/<producer>*.json` written since `startedAt`, as a run id. */
  private async newestRunRecord(
    worktree: string,
    producerId: string,
    startedAt: number,
  ): Promise<string | null> {
    const { fs } = this.workspace.platform;
    const dir = path.join(worktree, '.acadus', 'runs');
    let entries;
    try {
      entries = await fs.readDir(dir);
    } catch {
      return null;
    }
    let best: { name: string; mtimeMs: number } | undefined;
    for (const entry of entries) {
      if (!entry.name.endsWith('.json') || !entry.name.startsWith(producerId)) continue;
      const stat = await fs.stat(path.join(dir, entry.name));
      if (stat?.type !== 'file' || stat.mtimeMs < startedAt - 1000) continue;
      if (best === undefined || stat.mtimeMs > best.mtimeMs) {
        best = { name: entry.name, mtimeMs: stat.mtimeMs };
      }
    }
    return best ? best.name.slice(0, -'.json'.length) : null;
  }
}
