import type { ControllerEnvironment } from '../../src/views/ViewController';
import type { WebviewLike } from '../../src/views/messaging';

/** A webview that records what the host posts and lets a test speak as the page. */
export function fakeWebview() {
  const posted: Record<string, unknown>[] = [];
  const listeners = new Set<(message: unknown) => void>();
  let nextId = 1;
  const webview: WebviewLike = {
    postMessage: (message) => {
      posted.push(message as Record<string, unknown>);
      return Promise.resolve(true);
    },
    onDidReceiveMessage: (listener) => {
      listeners.add(listener);
      return { dispose: () => void listeners.delete(listener) };
    },
  };
  const send = (message: unknown): void => {
    for (const listener of [...listeners]) listener(message);
  };
  const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));
  return {
    webview,
    posted,
    /** The page tells the host something that needs no answer. */
    notify: (name: string, payload?: unknown) => send({ type: 'notify', name, payload }),
    /** The page asks the host and waits for the answer. */
    async request(
      method: string,
      params?: unknown,
      timeoutMs = 250,
    ): Promise<Record<string, unknown>> {
      const id = nextId++;
      send({ type: 'request', id, method, params });
      const attempts = Math.ceil(timeoutMs / 5);
      for (let i = 0; i < attempts; i++) {
        const answer = posted.find((m) => m['type'] === 'response' && m['id'] === id);
        if (answer) return answer;
        await flush();
      }
      throw new Error(`No answer to ${method}`);
    },
    send,
    flush,
    events: (name?: string) =>
      posted.filter((m) => m['type'] === 'event' && (name === undefined || m['name'] === name)),
  };
}

export const quietEnvironment: ControllerEnvironment = {
  log: { info: () => {}, warn: () => {}, error: () => {} },
  execute: () => Promise.resolve(undefined),
};
