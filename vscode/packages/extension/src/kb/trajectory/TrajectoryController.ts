import type { NavTarget, Trajectory } from '@acadus/core';
import type { TrajectoryProtocol, TrajectoryState } from '@acadus/webview-ui/trajectory/protocol';
import type { RequestHandlers, WithCommon } from '@acadus/webview-ui/protocol';
import { RequestError, type WebviewLike } from '../../views/messaging';
import { ViewController, type ControllerEnvironment } from '../../views/ViewController';
import { trajectoryState } from './state';

export interface TrajectoryDependencies {
  /** Open one target. The flow reports what it cannot open. */
  open(target: NavTarget): Promise<void>;
  /** Read the trajectory again and show it (the panel of the idea is updated). */
  reload(ideaId: string): Promise<unknown>;
  /** Ask which of several targets to open. `undefined` when the person cancels. */
  choose(targets: readonly NavTarget[]): Promise<NavTarget | undefined>;
}

/**
 * The extension side of one trajectory panel (parity items IDX-30, IDX-31, ACT-77, ACT-78). It sends the timeline
 * to the page, opens what a row names when the page asks, and reads the trajectory again on Reload.
 */
export class TrajectoryController extends ViewController<TrajectoryProtocol> {
  private current: Trajectory;

  constructor(
    webview: WebviewLike,
    env: ControllerEnvironment,
    trajectory: Trajectory,
    private readonly workspaceRoot: string,
    private readonly deps: TrajectoryDependencies,
  ) {
    super(webview, env);
    this.current = trajectory;
  }

  get ideaId(): string {
    return this.current.ideaId;
  }

  get trajectory(): Trajectory {
    return this.current;
  }

  /** Read the trajectory again and show it. */
  async reloadNow(): Promise<void> {
    await this.deps.reload(this.current.ideaId);
  }

  /** Show a newer trajectory of the same idea. */
  update(trajectory: Trajectory): void {
    this.current = trajectory;
    this.invalidate();
  }

  protected requests(): Omit<RequestHandlers<WithCommon<TrajectoryProtocol>>, 'command'> {
    return {
      openTarget: async ({ event, target }) => this.openTarget(event, target),
      reload: async () => {
        await this.reloadNow();
      },
    };
  }

  protected async push(): Promise<void> {
    await this.endpoint.emit('state', this.state());
  }

  state(): TrajectoryState {
    return trajectoryState(this.current, this.workspaceRoot);
  }

  /**
   * Open the target `target` of the event at `event`, or the first one. The numbers come from the page, which is
   * untrusted data, so anything that is not an index of this trajectory is refused. Resolves with whether a
   * target was opened.
   */
  async openTarget(event: unknown, target?: unknown): Promise<boolean> {
    if (!Number.isInteger(event)) throw new RequestError('That row does not exist.', 'no-row');
    const row = this.current.events[event as number];
    if (!row) throw new RequestError('That row does not exist.', 'no-row');
    if (row.targets.length === 0) return false;
    const chosen =
      target === undefined
        ? row.targets[0]
        : Number.isInteger(target)
          ? row.targets[target as number]
          : undefined;
    if (!chosen) throw new RequestError('That link does not exist.', 'no-target');
    await this.deps.open(chosen);
    return true;
  }

  /** The context-menu command: the target when the row has one, else a pick among them. */
  async openFromMenu(event: number): Promise<boolean> {
    const row = this.current.events[event];
    if (!row || row.targets.length === 0) return false;
    const chosen = row.targets.length === 1 ? row.targets[0] : await this.deps.choose(row.targets);
    if (!chosen) return false;
    await this.deps.open(chosen);
    return true;
  }
}

export type { ControllerEnvironment };
