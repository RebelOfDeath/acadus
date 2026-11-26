import path from 'node:path';
import type { Operation } from '../contracts/progress';
import { resolveSettings } from '../contracts/resolveSettings';
import type { AcadusWorkspace } from '../contracts/workspace';
import { serviceKey } from '../contracts/workspace';
import type {
  ExperimentComparison,
  ExperimentEntry,
  ExperimentPlan,
  ExperimentStatus,
} from '../model/experiments';
import type { JsonObject } from '../model/json';
import { ACADUS_EXP_MISSING } from '../model/execution';
import { AcadusExpKey, type ExpResult } from './AcadusExpCli';
import { MISSING_MESSAGE } from './AcadusExpRunner';
import { ExperimentFormat } from './ExperimentFormat';
import {
  isInProgress,
  parseExperimentComparison,
  parseExperimentEntry,
  parseExperimentPlan,
  parseExperimentStatus,
  problemTexts,
  sameCounts,
} from './ExperimentModels';
import {
  getArray,
  getBool,
  getInt,
  getString,
  isObject,
  parseJsonObject,
  textList,
} from './jsonAccess';
import { CONNECTION_CODES, nextDelay, PollPolicyKey } from './RunWatcher';

/** What a command gave: a `value`, or an `error` message with acadus-exp's failure `code` when it had one. Kotlin: `ExpAnswer`. */
export type ExpAnswer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string; readonly code: string | null };

function failed<T>(error: string, code: string | null = null): ExpAnswer<T> {
  return { ok: false, error, code };
}

/** The `experiment export` answer: where the bundle is and the acadus-kb command it prints. Kotlin: `ExperimentExport`. */
export interface ExperimentExport {
  readonly bundle: string | null;
  readonly directory: string | null;
  readonly runs: number;
  readonly excluded: number;
  readonly runFormat: string | null;
  /** `argv` of the printed command, starting with `acadus-kb`. */
  readonly argv: string[];
  readonly warnings: string[];
}

/** The `experiment aggregate` answer. Kotlin: `ExperimentAggregateInfo`. */
export interface ExperimentAggregateInfo {
  readonly path: string | null;
  readonly runId: string | null;
  readonly reused: boolean;
  readonly runs: number;
  readonly configurations: number;
}

export interface ExportOptions {
  outcome?: string | null;
  statement?: string | null;
  /** For an acadus-kb that does not read the experiment bundle. */
  omitExperiment?: boolean;
  /** For an acadus-kb that reads only `acadus-run/1`. */
  runFormatV1?: boolean;
}

/**
 * Everything acadus-exp is asked about experiments (`acadus-exp experiment ...`), and the following of experiments that are
 * running: a progress task polls `experiment status` with the back-off of the run watcher and ends when the driver and
 * every run are over. Experiments left in flight when the window closed are found again on activation from their state
 * files (`.acadus/experiments/<id>.state.json`) and followed again. Kotlin: `adapters/exp/ExperimentService.kt`.
 */
export interface ExperimentService {
  /** The runner setting names acadus-exp. Nothing is resumed or started otherwise. */
  isAcadusExpRunner(): boolean;
  isFollowed(id: string): boolean;
  list(): Promise<ExpAnswer<ExperimentEntry[]>>;
  status(id: string): Promise<ExpAnswer<ExperimentStatus>>;
  compare(id: string): Promise<ExpAnswer<ExperimentComparison>>;
  /** `experiment run ID --dry-run`, with the target when one is chosen. */
  dryRun(
    id: string,
    target: string | null | undefined,
    rerun?: boolean,
  ): Promise<ExpAnswer<ExperimentPlan>>;
  /** Starts the driver in the background (`--detach`) and follows the experiment. Returns the first state. */
  start(
    id: string,
    target: string | null | undefined,
    rerun?: boolean,
  ): Promise<ExpAnswer<ExperimentStatus>>;
  cancel(id: string): Promise<ExpAnswer<ExperimentStatus>>;
  aggregate(id: string): Promise<ExpAnswer<ExperimentAggregateInfo>>;
  /**
   * `experiment export ID`, which also aggregates. `omitExperiment` and `runFormatV1` are the options for an acadus-kb that
   * does not read the bundle or the `acadus-run/2` format.
   */
  export(
    id: string,
    options?: ExportOptions,
    operation?: Operation,
  ): Promise<ExpAnswer<ExperimentExport>>;
  /** Experiment ids whose state file says something is in progress: a driver that has not ended, or runs queued or running. */
  experimentsInFlight(): Promise<string[]>;
  /** Follows the experiments in {@link experimentsInFlight} that nobody follows; with `startTasks` false only finds them. */
  resumeInFlight(startTasks?: boolean): Promise<string[]>;
  /** Starts a progress task that follows `id` until it is over. A no-op when one already does. */
  follow(id: string): void;
  /**
   * Polls `experiment status` until the experiment is not in progress, with the delays of the poll policy. Connection problems
   * on a remote target are not failures: the experiment goes on there, so the watch asks again, slowly. Any other failure
   * counts, and the policy's number of them in a row end the watch (the experiment is left as it is). Cancelling the
   * operation cancels the experiment, unless the window is closing: a closing window leaves the driver running, which is what
   * lets it outlive the window. Returns the last status.
   */
  followToEnd(
    id: string,
    operation: Operation,
    onStatus?: (status: ExperimentStatus) => void,
  ): Promise<ExperimentStatus | undefined>;
  /** Resolves when every progress task this service started has ended. For tests and for shutdown. */
  whenIdle(): Promise<void>;
}
export const ExperimentServiceKey = serviceKey<ExperimentService>('acadus.exp.experiments');

const COMMAND_TIMEOUT_MS = 120_000;
const START_TIMEOUT_MS = 15 * 60 * 1000;
const EXPORT_TIMEOUT_MS = 5 * 60 * 1000;

export class ExperimentServiceImpl implements ExperimentService {
  private readonly followed = new Set<string>();
  private readonly tasks = new Set<Promise<unknown>>();
  private disposed = false;

  constructor(private readonly workspace: AcadusWorkspace) {}

  dispose(): void {
    this.disposed = true;
  }

  private get platform() {
    return this.workspace.platform;
  }

  private get cli() {
    return this.workspace.get(AcadusExpKey);
  }

  isAcadusExpRunner(): boolean {
    return resolveSettings((key) => this.platform.settings.get(key)).runner === 'acadus-exp';
  }

  isFollowed(id: string): boolean {
    return this.followed.has(id);
  }

  private async command<T>(
    args: string[],
    parse: (json: JsonObject) => T,
    options: { timeoutMs?: number; operation?: Operation } = {},
  ): Promise<ExpAnswer<T>> {
    const exe = await this.cli.resolve();
    if (exe === undefined) {
      return failed(`acadus-exp is not installed. ${MISSING_MESSAGE}`, ACADUS_EXP_MISSING);
    }
    const r = await this.cli.run(exe.path, args, {
      timeoutMs: options.timeoutMs ?? COMMAND_TIMEOUT_MS,
      ...(options.operation !== undefined ? { token: options.operation.token } : {}),
    });
    if (!r.ok || r.json === null) {
      return failed(failureText(r), r.code ?? (r.startError !== null ? ACADUS_EXP_MISSING : null));
    }
    return { ok: true, value: parse(r.json) };
  }

  list(): Promise<ExpAnswer<ExperimentEntry[]>> {
    return this.command(['experiment', 'list'], (json) =>
      (getArray(json, 'experiments') ?? []).flatMap((item) => {
        const entry = isObject(item) ? parseExperimentEntry(item) : null;
        return entry === null ? [] : [entry];
      }),
    );
  }

  status(id: string): Promise<ExpAnswer<ExperimentStatus>> {
    return this.command(['experiment', 'status', id], parseExperimentStatus);
  }

  compare(id: string): Promise<ExpAnswer<ExperimentComparison>> {
    return this.command(['experiment', 'compare', id], parseExperimentComparison);
  }

  dryRun(
    id: string,
    target: string | null | undefined,
    rerun = false,
  ): Promise<ExpAnswer<ExperimentPlan>> {
    return this.command([...runArgs(id, target, rerun), '--dry-run'], parseExperimentPlan);
  }

  async start(
    id: string,
    target: string | null | undefined,
    rerun = false,
  ): Promise<ExpAnswer<ExperimentStatus>> {
    const answer = await this.command(
      [...runArgs(id, target, rerun), '--detach'],
      parseExperimentStatus,
      {
        timeoutMs: START_TIMEOUT_MS,
      },
    );
    if (answer.ok) {
      this.notifyChanged(id);
      this.follow(id);
    }
    return answer;
  }

  async cancel(id: string): Promise<ExpAnswer<ExperimentStatus>> {
    const answer = await this.command(['experiment', 'cancel', id], parseExperimentStatus);
    this.notifyChanged(id);
    return answer;
  }

  async aggregate(id: string): Promise<ExpAnswer<ExperimentAggregateInfo>> {
    const answer = await this.command(['experiment', 'aggregate', id], (j) => ({
      path: getString(j, 'aggregate'),
      runId: getString(j, 'run_id'),
      reused: getBool(j, 'reused') ?? false,
      runs: getInt(j, 'runs') ?? 0,
      configurations: getInt(j, 'configurations') ?? 0,
    }));
    this.notifyChanged(id);
    return answer;
  }

  export(
    id: string,
    options: ExportOptions = {},
    operation?: Operation,
  ): Promise<ExpAnswer<ExperimentExport>> {
    const args = ['experiment', 'export', id];
    if (
      options.outcome !== undefined &&
      options.outcome !== null &&
      options.outcome.trim() !== ''
    ) {
      args.push(`--outcome=${options.outcome}`);
    }
    if (
      options.statement !== undefined &&
      options.statement !== null &&
      options.statement.trim() !== ''
    ) {
      args.push(`--statement=${options.statement}`);
    }
    if (options.omitExperiment === true) args.push('--omit-experiment');
    if (options.runFormatV1 === true) args.push('--run-format', 'acadus-run/1');
    return this.command(
      args,
      (j) => ({
        bundle: getString(j, 'bundle'),
        directory: getString(j, 'directory'),
        runs: getInt(j, 'runs') ?? 0,
        excluded: getInt(j, 'excluded') ?? 0,
        runFormat: getString(j, 'run_format'),
        argv: textList(j['argv']),
        warnings: textList(j['warnings']),
      }),
      { timeoutMs: EXPORT_TIMEOUT_MS, ...(operation !== undefined ? { operation } : {}) },
    );
  }

  // --- Following -----------------------------------------------------------------------------

  async experimentsInFlight(): Promise<string[]> {
    const dir = this.workspace.resolve('.acadus', 'experiments');
    let names: string[];
    try {
      names = (await this.platform.fs.readDir(dir))
        .filter((e) => e.type !== 'directory' && e.name.endsWith('.state.json'))
        .map((e) => e.name)
        .sort();
    } catch {
      return [];
    }
    const ids: string[] = [];
    for (const name of names) {
      let state: JsonObject | null;
      try {
        state = parseJsonObject(await this.platform.fs.readText(path.join(dir, name)));
      } catch {
        continue;
      }
      if (state === null) continue;
      const invocation = isObject(state['invocation']) ? state['invocation'] : null;
      const driverOpen =
        invocation !== null &&
        getString(invocation, 'ended_at') === null &&
        getString(invocation, 'state') === 'running';
      const active = (getArray(state, 'items') ?? []).some((item) => {
        const itemState = isObject(item) ? getString(item, 'state') : null;
        return itemState === 'queued' || itemState === 'running';
      });
      if (driverOpen || active) ids.push(name.slice(0, -'.state.json'.length));
    }
    return ids;
  }

  async resumeInFlight(startTasks = true): Promise<string[]> {
    if (!this.isAcadusExpRunner()) return [];
    const found = (await this.experimentsInFlight()).filter((id) => !this.followed.has(id));
    if (startTasks) for (const id of found) this.follow(id);
    return found;
  }

  follow(id: string): void {
    if (this.followed.has(id)) return;
    this.followed.add(id);
    const task = this.platform.prompts
      .withProgress({ title: `Acadus: experiment ${id}`, cancellable: true }, (operation) =>
        this.followToEnd(id, operation),
      )
      .catch((error: unknown) => {
        this.platform.log.warn(`Following experiment ${id} failed: ${String(error)}`);
      })
      .finally(() => {
        this.followed.delete(id);
        this.tasks.delete(task);
      });
    this.tasks.add(task);
  }

  async followToEnd(
    id: string,
    operation: Operation,
    onStatus: (status: ExperimentStatus) => void = () => {},
  ): Promise<ExperimentStatus | undefined> {
    const exe = await this.cli.resolve();
    if (exe === undefined) return undefined;
    const { token, progress } = operation;
    const policy = this.workspace.get(PollPolicyKey);
    const clock = this.platform.clock;
    let delay = policy.initialMs;
    let failures = 0;
    let cancelSent = false;
    let last: ExperimentStatus | undefined;
    for (;;) {
      if (token.isCancellationRequested && !cancelSent) {
        // A closing window leaves the driver running.
        if (this.disposed || this.workspace.isDisposed) return last;
        cancelSent = true;
        await this.cli.run(exe.path, ['experiment', 'cancel', id], {
          timeoutMs: COMMAND_TIMEOUT_MS,
        });
      }
      const r = await this.cli.run(exe.path, ['experiment', 'status', id], {
        timeoutMs: COMMAND_TIMEOUT_MS,
      });
      let connectionTrouble = false;
      const state = r.json === null ? null : getString(r.json, 'state');
      if (r.ok && r.json !== null && state !== null) {
        failures = 0;
        const s = parseExperimentStatus(r.json);
        if (last === undefined || !sameCounts(s.counts, last.counts) || s.state !== last.state) {
          progress.report({
            message: `Experiment ${id}: ${ExperimentFormat.progress(s.counts)} runs ended`,
          });
          onStatus(s);
          this.notifyChanged(id);
        }
        last = s;
        if (!isInProgress(s)) {
          this.notifyChanged(id);
          return s;
        }
      } else if (r.code !== null && CONNECTION_CODES.has(r.code)) {
        connectionTrouble = true;
        progress.report({
          detail: `Connection problem (${r.code}), the experiment is still running. Trying again.`,
        });
      } else {
        failures++;
        if (failures >= policy.maxConsecutiveFailures) return last;
      }
      try {
        // A cancel ends the wait; after it was sent the next wait runs to its end.
        await clock.sleep(delay, cancelSent ? undefined : token);
      } catch {
        // Cancelled while waiting: the next round sends the cancel.
      }
      delay = nextDelay(policy, delay, connectionTrouble);
    }
  }

  async whenIdle(): Promise<void> {
    while (this.tasks.size > 0) await Promise.allSettled([...this.tasks]);
  }

  private notifyChanged(id: string): void {
    if (!this.workspace.isDisposed)
      this.platform.events.emit('experimentsChanged', { experimentId: id });
  }
}

function runArgs(id: string, target: string | null | undefined, rerun: boolean): string[] {
  const args = ['experiment', 'run', id];
  if (target !== undefined && target !== null && target.trim() !== '')
    args.push('--target', target);
  if (rerun) args.push('--rerun');
  return args;
}

/** The reason, with the invalid-experiment problems appended when acadus-exp lists them. */
function failureText(r: ExpResult): string {
  const problems = problemTexts(r.json?.['problems']);
  return r.failureMessage() + (problems.length === 0 ? '' : `: ${problems.join('; ')}`);
}
