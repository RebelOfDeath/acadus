import type { RequestHandlers, WithCommon } from '@acadus/webview-ui/protocol';
import type { RunsProtocol } from '@acadus/webview-ui/views/runs/protocol';
import type { Disposable } from '@acadus/core';
import type { WebviewLike } from '../messaging';
import { RequestError } from '../messaging';
import type { ProjectHub } from '../ProjectHub';
import { ViewController, type ControllerEnvironment } from '../ViewController';
import { REFRESH_DELAY_MS } from '../ProjectModel';
import { runRow } from './display';
import { RUNS_LIMIT } from './FileRunsSource';

/** Hints that show once per install (parity item XC-26), kept in global state by id. */
export interface Hints {
  /** `true` when the hint has not been shown, and records it as shown. */
  takeOnce(id: string): boolean;
}

export const FAILED_RUN_HINT = 'Double-click a failed run to open its error output.';

export interface RunsDependencies {
  readonly hub: ProjectHub;
  readonly hints: Hints;
  /** Watch the run records of a workspace for changes made outside (acadus-exp writes them). */
  watchRuns(workspaceRoot: string, onChange: () => void): Disposable;
}

/**
 * The Runs table: the run records of the project, newest first. It refreshes on the run events and on a watcher over
 * `.acadus/runs`, coalesced for 150 ms; it never polls (parity items RUN-48 and XC-44).
 */
export class RunsController extends ViewController<RunsProtocol> {
  private timer: Disposable | undefined;

  constructor(
    webview: WebviewLike,
    env: ControllerEnvironment,
    private readonly deps: RunsDependencies,
  ) {
    super(webview, env);
  }

  override start(): this {
    super.start();
    const { hub } = this.deps;
    this.track(hub.onDidChangeProject(() => this.invalidate()));
    this.track(
      hub.watch(({ workspace }) => {
        const bus = workspace.platform.events;
        const later = () => this.later(workspace.platform.clock);
        return [
          bus.on('runsChanged', later),
          bus.on('runStarted', later),
          bus.on('runProgress', later),
          bus.on('runFinished', later),
          bus.on('propagationCompleted', later),
          this.deps.watchRuns(workspace.root, later),
        ];
      }),
    );
    this.track({ dispose: () => this.timer?.dispose() });
    return this;
  }

  private later(clock: { setTimer(callback: () => void, ms: number): Disposable }): void {
    this.timer?.dispose();
    this.timer = clock.setTimer(() => {
      this.timer = undefined;
      this.invalidate();
    }, REFRESH_DELAY_MS);
  }

  protected requests(): Omit<RequestHandlers<WithCommon<RunsProtocol>>, 'command'> {
    return {
      openLogs: async ({ runId }) => {
        const result = await this.env.execute('acadus.openRunLogs', [runId]);
        if (result === false) throw new RequestError(`Run ${runId} has no log files.`, 'no-logs');
        return true;
      },
    } as Omit<RequestHandlers<WithCommon<RunsProtocol>>, 'command'>;
  }

  protected async push(): Promise<void> {
    const context = this.deps.hub.context;
    if (!context) {
      await this.endpoint.emit('state', { runs: [], truncated: false });
      return;
    }
    const entries = await context.ports.runs.list(RUNS_LIMIT + 1);
    const runs = entries.slice(0, RUNS_LIMIT).map((entry) => runRow(entry));
    const hint =
      runs.some((run) => run.state === 'failed' || run.state === 'timed-out') &&
      this.deps.hints.takeOnce('acadus.gotit.failedrun')
        ? FAILED_RUN_HINT
        : undefined;
    await this.endpoint.emit('state', {
      runs,
      truncated: entries.length > RUNS_LIMIT,
      ...(hint ? { hint } : {}),
    });
  }
}
