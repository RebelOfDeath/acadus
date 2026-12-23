import type { MessageTransport } from '../protocol';
import type { PageStateStore } from '../kit/host';

/** What a host that is not VS Code puts on `window` before the page's script runs. */
export interface AcadusHost {
  postMessage(message: unknown): void;
  /** Set by the page. The host calls it with each message. */
  onmessage?: ((message: unknown) => void) | null;
}

declare global {
  interface Window {
    acadusHost?: AcadusHost;
    acquireVsCodeApi?: () => {
      postMessage(message: unknown): void;
      getState(): unknown;
      setState(state: unknown): void;
    };
  }
}

export interface HostConnection {
  transport: MessageTransport;
  store: PageStateStore;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** The one place the page knows which host it runs in. */
export function connectHost(given?: AcadusHost): HostConnection {
  const host = given ?? window.acadusHost;
  if (host) {
    let state: Record<string, unknown> = {};
    return {
      transport: {
        postMessage: (message) => host.postMessage(message),
        onMessage(listener) {
          host.onmessage = listener;
          return () => {
            host.onmessage = null;
          };
        },
      },
      store: { get: () => state, set: (value) => (state = value) },
    };
  }
  if (!window.acquireVsCodeApi) throw new Error('The page has no host to talk to.');
  const api = window.acquireVsCodeApi();
  return {
    transport: {
      postMessage: (message) => api.postMessage(message),
      onMessage(listener) {
        const handler = (event: MessageEvent) => listener(event.data);
        window.addEventListener('message', handler);
        return () => window.removeEventListener('message', handler);
      },
    },
    store: { get: () => asRecord(api.getState()), set: (value) => api.setState(value) },
  };
}
