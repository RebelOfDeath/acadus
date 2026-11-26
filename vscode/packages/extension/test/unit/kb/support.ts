import type { WebviewLike } from '../../../src/views/messaging';
import type { ControllerEnvironment } from '../../../src/views/ViewController';

export { kbWorkspace, tempDir, type KbTestWorkspace } from '../../../../core/test/kb/support';

/** A webview that records what the host posts and lets a test send what the page would. */
export class FakeWebview implements WebviewLike {
  readonly posted: { type: string; name?: string; payload?: unknown }[] = [];
  private listener: ((message: unknown) => void) | undefined;

  postMessage(message: unknown): PromiseLike<boolean> {
    this.posted.push(message as { type: string; name?: string; payload?: unknown });
    return Promise.resolve(true);
  }

  onDidReceiveMessage(listener: (message: unknown) => void): { dispose(): void } {
    this.listener = listener;
    return { dispose: () => (this.listener = undefined) };
  }

  /** The page sends a notification. */
  notify(name: string, payload?: unknown): void {
    this.listener?.({ type: 'notify', name, payload });
  }

  /** The page sends a request; resolves with the response. */
  async request(id: number, method: string, params?: unknown): Promise<unknown> {
    this.listener?.({ type: 'request', id, method, params });
    await waitUntil(() =>
      this.posted.some((m) => m.type === 'response' && (m as { id?: number }).id === id),
    );
    return this.posted.find((m) => m.type === 'response' && (m as { id?: number }).id === id);
  }

  /** The payloads of the events called `name`, oldest first. */
  events(name: string): unknown[] {
    return this.posted.filter((m) => m.type === 'event' && m.name === name).map((m) => m.payload);
  }

  last(name: string): unknown {
    return this.events(name).at(-1);
  }
}

export async function waitUntil(
  condition: () => boolean | Promise<boolean>,
  timeoutMs = 15_000,
): Promise<void> {
  const started = Date.now();
  while (!(await condition())) {
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out after ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

export function controllerEnvironment(
  executed: { id: string; args: readonly unknown[] }[] = [],
): ControllerEnvironment & { logged: string[] } {
  const logged: string[] = [];
  return {
    logged,
    log: {
      info: (message) => void logged.push(`info: ${message}`),
      warn: (message) => void logged.push(`warn: ${message}`),
      error: (message) => void logged.push(`error: ${message}`),
    },
    execute: (id, args) => {
      executed.push({ id, args });
      return Promise.resolve(undefined);
    },
  };
}
