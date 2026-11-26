import type {
  NotificationHandlers,
  ProtocolSpec,
  RequestHandlers,
  WithCommon,
} from '@acadus/webview-ui/protocol';
import { commandHandler, ViewEndpoint, type EndpointLog, type WebviewLike } from './messaging';

/** What every controller gets from the registration: a log and a way to run commands. */
export interface ControllerEnvironment {
  readonly log: EndpointLog & { info(message: string): void };
  execute(id: string, args: readonly unknown[]): PromiseLike<unknown>;
}

/**
 * The extension side of one webview view. It owns the {@link ViewEndpoint}, answers the `ready` of the page by
 * pushing the state, and pushes again when the data changed. While the view is hidden nothing is pushed:
 * the change is remembered and sent when the view is shown, so a hidden view costs no work (the editor
 * discards the page of a hidden view anyway, and `ready` fires again when it comes back).
 *
 * Subclasses implement `requests` and `push`. This class does not import the editor API.
 */
export abstract class ViewController<P extends ProtocolSpec> {
  protected endpoint!: ViewEndpoint<P>;
  private visible = true;
  private dirty = false;
  private ready = false;
  private disposed = false;
  private readonly owned: { dispose(): void }[] = [];

  constructor(
    private readonly webview: WebviewLike,
    protected readonly env: ControllerEnvironment,
  ) {}

  /**
   * Connect to the page. Called once, after the subclass constructor has run, because the handlers are built
   * from the subclass's fields. Returns the controller, so a factory can write `new Controller(...).start()`.
   */
  start(): this {
    this.endpoint = new ViewEndpoint<P>(this.webview, {
      requests: {
        ...this.requests(),
        command: commandHandler((id, args) => this.env.execute(id, args)),
      } as RequestHandlers<WithCommon<P>>,
      notifications: {
        ready: () => {
          this.env.log.info('page ready');
          this.ready = true;
          this.dirty = false;
          void this.pushSafely();
        },
        ...this.notifications(),
      },
      log: this.env.log,
    });
    return this;
  }

  /** Dispose `item` with the controller. Returns it. */
  protected track<T extends { dispose(): void }>(item: T): T {
    this.owned.push(item);
    return item;
  }

  /** The handlers of the view's own requests (everything but `command`). */
  protected abstract requests(): Omit<RequestHandlers<WithCommon<P>>, 'command'>;

  /** Handlers of notifications other than `ready` and `error`. */
  protected notifications(): NotificationHandlers<WithCommon<P>> {
    return {};
  }

  /** Send the current state to the page. */
  protected abstract push(): Promise<void> | void;

  /** The data changed: send it now, or when the view is shown. */
  protected invalidate(): void {
    if (this.disposed) return;
    if (!this.visible || !this.ready) {
      this.dirty = true;
      return;
    }
    void this.pushSafely();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    if (visible && this.dirty && this.ready) {
      this.dirty = false;
      void this.pushSafely();
    }
  }

  isVisible(): boolean {
    return this.visible;
  }

  dispose(): void {
    this.disposed = true;
    for (const item of this.owned.splice(0)) item.dispose();
    this.endpoint?.dispose();
  }

  private async pushSafely(): Promise<void> {
    try {
      await this.push();
    } catch (error) {
      this.env.log.error(
        `Could not update a view: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
