import type { Disposable } from '@acadus/core';
import type { RequestHandlers, WithCommon } from '@acadus/webview-ui/protocol';
import type {
  ExperimentDetail,
  ExperimentsProtocol,
} from '@acadus/webview-ui/views/experiments/protocol';
import { RequestError, type WebviewLike } from '../messaging';
import type { ProjectHub } from '../ProjectHub';
import { REFRESH_DELAY_MS } from '../ProjectModel';
import { ViewController, type ControllerEnvironment } from '../ViewController';
import {
  compareEmptyText,
  compareRows,
  experimentRow,
  invalidDetail,
  runRows,
  summaryLine,
} from './format';

export interface ExperimentsDependencies {
  readonly hub: ProjectHub;
  /** Watch `.acadus/experiments` and the run records for changes made outside. */
  watchExperiments(workspaceRoot: string, onChange: () => void): Disposable;
}

/**
 * The Experiments view. Under the built-in runner it shows one note and asks acadus-exp nothing (parity item
 * IDX-01). Under acadus-exp it lists the experiments and loads the status and comparison of the selected one on
 * request. It refreshes on `experimentsChanged`, on `runsChanged` while an experiment is running, and on a
 * watcher, coalesced; it never polls (IDX-05, XC-44).
 */
export class ExperimentsController extends ViewController<ExperimentsProtocol> {
  private timer: Disposable | undefined;
  private lastRunning = false;
  private pendingReveal: string | undefined;

  constructor(
    webview: WebviewLike,
    env: ControllerEnvironment,
    private readonly deps: ExperimentsDependencies,
  ) {
    super(webview, env);
  }

  /** Select an experiment in the page, once the page has the list (it is sent with the next state). */
  reveal(id: string): void {
    this.pendingReveal = id;
    this.invalidate();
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
          bus.on('experimentsChanged', later),
          // Run records change often; they matter here only while an experiment is running.
          bus.on('runsChanged', () => {
            if (this.lastRunning) later();
          }),
          workspace.platform.settings.onDidChange((event) => {
            if (event.affects('acadus.runner.kind')) later();
          }),
          this.deps.watchExperiments(workspace.root, later),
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

  protected requests(): Omit<RequestHandlers<WithCommon<ExperimentsProtocol>>, 'command'> {
    return {
      loadDetail: async ({ id }): Promise<ExperimentDetail> => {
        const ports = this.deps.hub.context?.ports.experiments;
        if (!ports) throw new RequestError('No project is open.', 'no-project');
        const listed = await ports.list();
        const entry = listed.entries.find((e) => e.id === id);
        if (entry && !entry.valid) return invalidDetail(entry);
        const status = await ports.status(id);
        const statusError = 'error' in status ? status.error : undefined;
        // The comparison is asked for only when the status came back, as in the Kotlin panel.
        const compare = statusError === undefined ? await ports.compare(id) : undefined;
        const compareError = compare && 'error' in compare ? compare.error : undefined;
        const comparison = compare && 'comparison' in compare ? compare.comparison : undefined;
        return {
          experimentId: id,
          summary: summaryLine('status' in status ? status.status : undefined, statusError),
          invalid: false,
          runs: 'status' in status ? runRows(status.status.runs) : [],
          comparison: compareRows(comparison),
          compareEmpty: compareEmptyText(comparison, compareError),
        };
      },
    };
  }

  protected async push(): Promise<void> {
    const ports = this.deps.hub.context?.ports.experiments;
    if (!ports?.runnerIsExp()) {
      this.lastRunning = false;
      await this.endpoint.emit('state', { kind: 'needsExp' });
      return;
    }
    const listed = await ports.list();
    if (listed.expMissing) {
      this.lastRunning = false;
      await this.endpoint.emit('state', { kind: 'expMissing' });
      return;
    }
    this.lastRunning = listed.entries.some((e) => e.state === 'running');
    const reveal = this.pendingReveal;
    this.pendingReveal = undefined;
    await this.endpoint.emit('state', {
      kind: 'ready',
      experiments: listed.entries.map(experimentRow),
      ...(listed.error ? { error: listed.error } : {}),
      ...(reveal ? { reveal } : {}),
    });
  }
}
