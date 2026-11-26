import {
  isWebviewToHost,
  type EventName,
  type EventPayload,
  type NotificationHandlers,
  type PayloadArgs,
  type ProtocolError,
  type ProtocolSpec,
  type RequestHandlers,
  type WithCommon,
} from '@acadus/webview-ui/protocol';

/** The part of `vscode.Webview` the endpoint needs. A test passes a fake. */
export interface WebviewLike {
  postMessage(message: unknown): PromiseLike<boolean>;
  onDidReceiveMessage(listener: (message: unknown) => void): { dispose(): void };
}

export interface EndpointLog {
  warn(message: string): void;
  error(message: string): void;
}

/** A failure with a message for the user and a short code, which the webview receives as the error. */
export class RequestError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'RequestError';
  }
}

export interface EndpointOptions<P extends ProtocolSpec> {
  /** Answers to the requests of the view, including the common `command` request. */
  requests: RequestHandlers<WithCommon<P>>;
  /** Reactions to notifications. `ready` and `error` are handled here when left out. */
  notifications?: NotificationHandlers<WithCommon<P>>;
  log: EndpointLog;
}

/**
 * The host end of the protocol for one webview. It answers each request by id, passes notifications on, and
 * pushes events. Everything from the webview is untrusted data: a message that is not part of the protocol, an
 * unknown method and a handler that throws are all answered or logged, never allowed to break the view.
 */
export class ViewEndpoint<P extends ProtocolSpec> {
  private readonly subscription: { dispose(): void };
  private disposed = false;

  constructor(
    private readonly webview: WebviewLike,
    private readonly options: EndpointOptions<P>,
  ) {
    this.subscription = webview.onDidReceiveMessage((message) => this.receive(message));
  }

  /** Push an event to the webview. Resolves to `false` when the webview is gone or hidden. */
  async emit<K extends EventName<WithCommon<P>>>(
    name: K,
    ...payload: PayloadArgs<EventPayload<WithCommon<P>, K>>
  ): Promise<boolean> {
    if (this.disposed) return false;
    try {
      return await this.webview.postMessage({ type: 'event', name, payload: payload[0] });
    } catch {
      return false;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.subscription.dispose();
  }

  private receive(message: unknown): void {
    if (this.disposed) return;
    if (!isWebviewToHost(message)) {
      this.options.log.warn('A webview sent a message that is not part of the protocol.');
      return;
    }
    if (message.type === 'notify') {
      const handlers = this.options.notifications as
        Record<string, ((payload: unknown) => void) | undefined> | undefined;
      const handler = handlers?.[message.name];
      if (handler) {
        try {
          handler(message.payload);
        } catch (error) {
          this.options.log.error(`Notification ${message.name} failed: ${describe(error)}`);
        }
      } else if (message.name === 'error') {
        const payload = message.payload as { message?: unknown; stack?: unknown } | undefined;
        this.options.log.error(
          `Webview error: ${String(payload?.message)}${typeof payload?.stack === 'string' ? `\n${payload.stack}` : ''}`,
        );
      }
      return;
    }
    void this.answer(message.id, message.method, message.params);
  }

  private async answer(id: number, method: string, params: unknown): Promise<void> {
    const handlers = this.options.requests as unknown as Record<
      string,
      ((params: unknown) => unknown) | undefined
    >;
    const handler = Object.hasOwn(handlers, method) ? handlers[method] : undefined;
    let response: unknown;
    if (!handler) {
      response = {
        type: 'response',
        id,
        ok: false,
        error: { message: `Unknown request ${method}.`, code: 'unknown-method' },
      };
    } else {
      try {
        response = { type: 'response', id, ok: true, result: await handler(params) };
      } catch (error) {
        const failure: ProtocolError =
          error instanceof RequestError
            ? { message: error.message, ...(error.code ? { code: error.code } : {}) }
            : { message: describe(error) };
        if (!(error instanceof RequestError))
          this.options.log.error(`Request ${method} failed: ${describe(error)}`);
        response = { type: 'response', id, ok: false, error: failure };
      }
    }
    if (!this.disposed) await this.webview.postMessage(response).then(undefined, () => undefined);
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Editor commands a webview may run besides the `acadus.*` ones. */
const ALLOWED_EDITOR_COMMANDS: ReadonlySet<string> = new Set([
  'workbench.action.openSettings',
  'workbench.action.openWalkthrough',
  'workbench.mcp.listServer',
  'workbench.action.files.openFolder',
]);

/** Whether a webview may run command `id`: any `acadus.` command, and a short list of editor commands. */
export function isCommandAllowed(id: string): boolean {
  return /^acadus\.[A-Za-z0-9_.]+$/.test(id) || ALLOWED_EDITOR_COMMANDS.has(id);
}

/** The handler of the common `command` request: runs the command through `execute` if the id is allowed. */
export function commandHandler(
  execute: (id: string, args: readonly unknown[]) => PromiseLike<unknown>,
): RequestHandlers<WithCommon<ProtocolSpec>>['command'] {
  return async (params) => {
    if (typeof params?.id !== 'string' || !isCommandAllowed(params.id)) {
      throw new RequestError(
        `The command ${String(params?.id)} is not available to a view.`,
        'command-refused',
      );
    }
    return await execute(params.id, Array.isArray(params.args) ? params.args : []);
  };
}
