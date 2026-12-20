import type {
  EventName,
  EventPayload,
  NotificationName,
  NotificationPayload,
  PayloadArgs,
  ProtocolSpec,
  RequestName,
  RequestParams,
  RequestResult,
} from './spec';
import { isHostToWebview, type ProtocolError, type WebviewToHostMessage } from './messages';

/** The part of the editor's `acquireVsCodeApi()` result and of `window` the client needs. Tests pass a fake. */
export interface MessageTransport {
  postMessage(message: WebviewToHostMessage): void;
  /** Subscribe to host messages; returns the unsubscribe function. */
  onMessage(listener: (data: unknown) => void): () => void;
}

/** A request that failed on the host, or that no one answered. */
export class RequestFailed extends Error {
  readonly code: string | undefined;
  constructor(error: ProtocolError) {
    super(error.message);
    this.name = 'RequestFailed';
    this.code = error.code;
  }
}

export interface ProtocolClient<P extends ProtocolSpec> {
  request<K extends RequestName<P>>(
    method: K,
    ...params: PayloadArgs<RequestParams<P, K>>
  ): Promise<RequestResult<P, K>>;
  notify<K extends NotificationName<P>>(
    name: K,
    ...payload: PayloadArgs<NotificationPayload<P, K>>
  ): void;
  /** Listen to a host event. Returns the unsubscribe function. */
  on<K extends EventName<P>>(name: K, listener: (payload: EventPayload<P, K>) => void): () => void;
  /** Stop listening and fail the requests still waiting. */
  dispose(): void;
}

export interface ClientOptions {
  /** Milliseconds after which an unanswered request fails. Default 30 000. */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;

/** How many events of one name are kept for a listener that is not there yet. */
const MAX_UNHEARD = 20;

/**
 * The webview end of the protocol. Requests carry an increasing id, so answers match even when they arrive out
 * of order, and each has a timeout so a host that went away does not leave the UI waiting for good.
 */
export function createClient<P extends ProtocolSpec>(
  transport: MessageTransport,
  options: ClientOptions = {},
): ProtocolClient<P> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let nextId = 1;
  let disposed = false;
  const pending = new Map<
    number,
    {
      resolve(value: unknown): void;
      reject(error: Error): void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  // An event that arrives before anything listens for it is kept for the first listener. A page sends `ready` as
  // soon as it is mounted, and the host answers at once, which can be before the effects that subscribe have run.
  const unheard = new Map<string, unknown[]>();

  const unsubscribe = transport.onMessage((data) => {
    if (!isHostToWebview(data)) return;
    if (data.type === 'event') {
      const current = [...(listeners.get(data.name) ?? [])];
      if (current.length === 0) {
        const kept = unheard.get(data.name) ?? [];
        kept.push(data.payload);
        // Only the latest few are worth keeping: a state event replaces the one before it.
        unheard.set(data.name, kept.slice(-MAX_UNHEARD));
        return;
      }
      for (const listener of current) listener(data.payload);
      return;
    }
    const waiting = pending.get(data.id);
    if (!waiting) return;
    pending.delete(data.id);
    clearTimeout(waiting.timer);
    if (data.ok) waiting.resolve(data.result);
    else waiting.reject(new RequestFailed(data.error));
  });

  return {
    request(method, ...params) {
      if (disposed)
        return Promise.reject(
          new RequestFailed({ message: 'The view was closed.', code: 'closed' }),
        );
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new RequestFailed({ message: `No answer to ${method}.`, code: 'timeout' }));
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        transport.postMessage({ type: 'request', id, method, params: params[0] });
      });
    },
    notify(name, ...payload) {
      if (!disposed) transport.postMessage({ type: 'notify', name, payload: payload[0] });
    },
    on(name, listener) {
      let set = listeners.get(name);
      if (!set) listeners.set(name, (set = new Set()));
      const typed = listener as (payload: unknown) => void;
      set.add(typed);
      const kept = unheard.get(name);
      if (kept) {
        unheard.delete(name);
        for (const payload of kept) typed(payload);
      }
      return () => set.delete(typed);
    },
    dispose() {
      disposed = true;
      unsubscribe();
      for (const [id, waiting] of pending) {
        clearTimeout(waiting.timer);
        waiting.reject(new RequestFailed({ message: 'The view was closed.', code: 'closed' }));
        pending.delete(id);
      }
      listeners.clear();
      unheard.clear();
    },
  };
}
