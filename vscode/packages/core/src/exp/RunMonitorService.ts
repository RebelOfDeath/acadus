import type { Disposable } from '../contracts/disposable';
import { toDisposable } from '../contracts/disposable';
import type { Operation } from '../contracts/progress';
import { resolveSettings } from '../contracts/resolveSettings';
import type { AcadusWorkspace } from '../contracts/workspace';
import { serviceKey } from '../contracts/workspace';
import type { ExpRunSummary } from '../model/experiments';
import { RunState } from '../model/runRecord';
import { RunRecordStoreKey } from '../records/RunRecordStore';
import { AcadusExpKey } from './AcadusExpCli';
import { isActiveSummary, parseRunSummary } from './ExpModels';
import { getArray, isObject } from './jsonAccess';
import { lastLogLine } from './RunLogs';
import { describeState, PollPolicyKey, RunWatcher, type Watched } from './RunWatcher';

/** What a run that nobody waited for ended with: the last summary and, when the watch gave up, why. */
export interface ResumedRunEnd {
  readonly summary: ExpRunSummary;
  readonly watched: Watched;
  /** The watch stopped without the run settling: acadus-exp stopped answering. */
  readonly lostContact: string | undefined;
}

/**
 * Keeps track of acadus-exp runs that are in flight, so that they outlive the editor. A run started from the editor is
 * followed by the regenerate that started it; one that was still running when the window closed (or that was started
 * from a terminal) is found again on activation in `.acadus/jobs/` and followed by a progress task of its own, with
 * Cancel. Kotlin: `adapters/exp/RunMonitorService.kt`. The notification when such a run ends (RUN-33) belongs to the
 * shell: it subscribes with {@link onResumedRunEnded}; nothing is propagated without a click.
 */
export interface RunMonitor {
  /** Marks `runId` as followed by someone; `false` when it already was. */
  track(runId: string): boolean;
  untrack(runId: string): void;
  isTracked(runId: string): boolean;
  /** True when `.acadus/jobs/` holds the handle of at least one run: the cheap test before any process starts. */
  hasJobFiles(): Promise<boolean>;
  /**
   * The runs acadus-exp says are in progress (`runs --active`, which also finalizes the ones that ended). Empty when
   * acadus-exp is not the runner, not installed, or does not answer.
   */
  activeRuns(): Promise<ExpRunSummary[]>;
  /**
   * Finds the runs that are queued or running and that nobody follows yet, and (with `startTasks`) starts a progress
   * task for each; the tasks are not awaited. Returns them. A `lost` run is shown by the Runs view and not followed.
   * Starts no process when `.acadus/jobs/` has no handle.
   */
  resumeInFlight(startTasks?: boolean): Promise<ExpRunSummary[]>;
  /**
   * Follows `runId` until it settles, cancelling it when the operation is cancelled (unless the window is closing),
   * and reports the end. Returns what the watch saw; `undefined` without an acadus-exp.
   */
  followToEnd(
    runId: string,
    operation: Operation,
    first?: ExpRunSummary,
  ): Promise<Watched | undefined>;
  /** Asks acadus-exp to cancel `runId`; the summary it printed, or `undefined` when it did not answer. Safe twice. */
  cancel(runId: string): Promise<ExpRunSummary | undefined>;
  /** `status RUN`, which also finalizes a run that ended. */
  refresh(runId: string): Promise<ExpRunSummary | undefined>;
  /** True while a run is queued or running according to the record files, without starting a process. */
  hasActiveRecords(): Promise<boolean>;
  /** A followed run that no regenerate waits for ended (RUN-33). */
  onResumedRunEnded(listener: (end: ResumedRunEnd) => void): Disposable;
  /** Resolves when every progress task this service started has ended. For tests and for shutdown. */
  whenIdle(): Promise<void>;
}
export const RunMonitorKey = serviceKey<RunMonitor>('acadus.exp.runMonitor');

export class RunMonitorService implements RunMonitor {
  private readonly tracked = new Set<string>();
  private readonly tasks = new Set<Promise<unknown>>();
  private readonly endListeners = new Set<(end: ResumedRunEnd) => void>();
  private disposed = false;

  constructor(private readonly workspace: AcadusWorkspace) {}

  dispose(): void {
    this.disposed = true;
    this.endListeners.clear();
  }

  private get platform() {
    return this.workspace.platform;
  }

  private get cli() {
    return this.workspace.get(AcadusExpKey);
  }

  /** A closing window does not cancel the runs it follows. */
  private mayCancel = (): boolean => !this.disposed && !this.workspace.isDisposed;

  track(runId: string): boolean {
    if (this.tracked.has(runId)) return false;
    this.tracked.add(runId);
    return true;
  }

  untrack(runId: string): void {
    this.tracked.delete(runId);
  }

  isTracked(runId: string): boolean {
    return this.tracked.has(runId);
  }

  async hasJobFiles(): Promise<boolean> {
    try {
      const entries = await this.platform.fs.readDir(this.workspace.resolve('.acadus', 'jobs'));
      return entries.some((e) => e.type !== 'directory' && e.name.endsWith('.json'));
    } catch {
      return false;
    }
  }

  private runnerIsAcadusExp(): boolean {
    return resolveSettings((key) => this.platform.settings.get(key)).runner === 'acadus-exp';
  }

  async activeRuns(): Promise<ExpRunSummary[]> {
    return (await this.queryActive()).runs;
  }

  private async queryActive(): Promise<{ runs: ExpRunSummary[]; problem: string | undefined }> {
    if (!this.runnerIsAcadusExp()) return { runs: [], problem: undefined };
    const exe = await this.cli.resolve();
    if (exe === undefined) return { runs: [], problem: 'acadus-exp is not installed' };
    // `runs --active` lists what is in flight after finalizing the runs that ended. An acadus-exp without `--active`
    // rejects it with a usage error and no JSON line; `status` with no run says the same then.
    let r = await this.cli.run(exe.path, ['runs', '--active', '--limit', '0']);
    if (r.json === null && r.startError === null && !r.timedOut) {
      r = await this.cli.run(exe.path, ['status']);
    }
    if (!r.ok) return { runs: [], problem: r.failureMessage() };
    const runs = (getArray(r.json, 'runs') ?? []).flatMap((item) =>
      isObject(item) ? [parseRunSummary(item)] : [],
    );
    return { runs, problem: undefined };
  }

  async resumeInFlight(startTasks = true): Promise<ExpRunSummary[]> {
    if (!(await this.hasJobFiles())) return [];
    const resumed = (await this.activeRuns()).filter(
      (s) => isActiveSummary(s) && s.runId !== null && !this.tracked.has(s.runId),
    );
    if (startTasks) for (const summary of resumed) this.startTask(summary);
    this.notifyChanged();
    return resumed;
  }

  private startTask(summary: ExpRunSummary): void {
    const runId = summary.runId;
    if (runId === null || !this.track(runId)) return;
    const task = this.platform.prompts
      .withProgress(
        { title: `Acadus: run ${runId} (${summary.state ?? 'unknown'})`, cancellable: true },
        (operation) => this.followToEnd(runId, operation, summary),
      )
      .catch((error: unknown) => {
        this.platform.log.warn(`Following run ${runId} failed: ${String(error)}`);
      })
      .finally(() => {
        this.untrack(runId);
        this.tasks.delete(task);
      });
    this.tasks.add(task);
  }

  async followToEnd(
    runId: string,
    operation: Operation,
    first?: ExpRunSummary,
  ): Promise<Watched | undefined> {
    const exe = await this.cli.resolve();
    if (exe === undefined) return undefined;
    const { progress } = operation;
    progress.report({ message: `Run ${runId}` });
    const watcher = new RunWatcher(
      this.cli,
      exe.path,
      this.platform.clock,
      this.workspace.get(PollPolicyKey),
      undefined,
      this.mayCancel,
    );
    const watched = await watcher.await(runId, operation, {
      onState: (s) => {
        progress.report({ message: `Run ${runId}: ${describeState(s.state)}` });
        if (s.producerId !== null && s.state !== null) {
          this.platform.events.emit('runProgress', {
            runId,
            producerId: s.producerId,
            state: s.state,
          });
        }
        this.notifyChanged();
      },
      onOutput: (_stream, text) => {
        const line = lastLogLine(text);
        if (line !== undefined) progress.report({ detail: line });
      },
      onNotice: (notice) => progress.report({ detail: notice ?? '' }),
    });
    this.notifyChanged();
    const summary = watched.summary ?? first;
    if (summary !== undefined) {
      if (summary.producerId !== null && summary.state !== null && isEnded(summary.state)) {
        this.platform.events.emit('runFinished', {
          runId,
          producerId: summary.producerId,
          state: summary.state,
          exitCode: summary.exitCode,
        });
      }
      for (const listener of [...this.endListeners]) {
        try {
          listener({ summary, watched, lostContact: watched.lostContact });
        } catch (error) {
          this.platform.log.warn(`A listener of resumed runs failed: ${String(error)}`);
        }
      }
    }
    return watched;
  }

  async cancel(runId: string): Promise<ExpRunSummary | undefined> {
    return this.single(['cancel', runId]);
  }

  async refresh(runId: string): Promise<ExpRunSummary | undefined> {
    const summary = await this.single(['status', runId]);
    this.notifyChanged();
    return summary;
  }

  private async single(args: string[]): Promise<ExpRunSummary | undefined> {
    const exe = await this.cli.resolve();
    if (exe === undefined) return undefined;
    const r = await this.cli.run(exe.path, args, { timeoutMs: 120_000 });
    const json = r.json;
    return json !== null && typeof json['state'] === 'string' ? parseRunSummary(json) : undefined;
  }

  async hasActiveRecords(): Promise<boolean> {
    const runs = await this.workspace.get(RunRecordStoreKey).list();
    return runs.some(
      (run) => run.record.state === RunState.QUEUED || run.record.state === RunState.RUNNING,
    );
  }

  onResumedRunEnded(listener: (end: ResumedRunEnd) => void): Disposable {
    this.endListeners.add(listener);
    return toDisposable(() => this.endListeners.delete(listener));
  }

  async whenIdle(): Promise<void> {
    while (this.tasks.size > 0) await Promise.allSettled([...this.tasks]);
  }

  private notifyChanged(): void {
    if (!this.workspace.isDisposed) this.platform.events.emit('runsChanged');
  }
}

function isEnded(state: string): boolean {
  return (
    state === RunState.FINISHED ||
    state === RunState.FAILED ||
    state === RunState.CANCELLED ||
    state === RunState.LOST
  );
}
