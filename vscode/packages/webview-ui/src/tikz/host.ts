import type { MessageTransport } from '../protocol';
import type { PageStateStore } from '../kit/host';

/**
 * The adapter for a host that is not VS Code, such as the JetBrains plugin's JCEF browser. Keep it stable.
 *
 * Before `editor.js` (an ES module) runs, the host sets `window.acadusHost`. It loads `editor.css`, gives the page an
 * empty `<div id="root">`, and the page mounts itself there; a root with `data-manual` is left for the host to pass to
 * the exported `mount(root, { host })`, which returns a function that takes the page down again.
 *
 * Messages are the envelopes of `../protocol`, as plain objects, with the requests and events of `./protocol`.
 * The page calls `postMessage`, and assigns `onmessage`, which the host then calls with each message.
 */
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
