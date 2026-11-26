import { render, type ComponentChild } from 'preact';
import { act } from 'preact/test-utils';
import type { MessageTransport } from '../src/protocol';
import type { WebviewToHostMessage } from '../src/protocol';
import { HostProvider, type PageStateStore } from '../src/kit/host';
import { createClient } from '../src/protocol';

export interface FakeHost {
  readonly sent: WebviewToHostMessage[];
  /** Deliver a message to the webview. */
  receive(message: unknown): void;
  readonly transport: MessageTransport;
  /** The most recent request of a method. */
  lastRequest(method: string): Extract<WebviewToHostMessage, { type: 'request' }> | undefined;
}

export function fakeHost(): FakeHost {
  const sent: WebviewToHostMessage[] = [];
  const listeners = new Set<(data: unknown) => void>();
  return {
    sent,
    receive: (message) => {
      for (const listener of [...listeners]) listener(message);
    },
    transport: {
      postMessage: (message) => void sent.push(message),
      onMessage(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    lastRequest(method) {
      return [...sent]
        .reverse()
        .find(
          (m): m is Extract<WebviewToHostMessage, { type: 'request' }> =>
            m.type === 'request' && m.method === method,
        );
    },
  };
}

export function memoryStore(initial: Record<string, unknown> = {}): PageStateStore {
  let value = initial;
  return { get: () => value, set: (next) => void (value = next) };
}

export interface Mounted {
  readonly root: HTMLElement;
  readonly host: FakeHost;
  rerender(node: ComponentChild): Promise<void>;
  unmount(): void;
}

/** Render `node` inside the host context the kit needs, into the document body. */
export async function mount(
  node: ComponentChild,
  host: FakeHost = fakeHost(),
  store = memoryStore(),
): Promise<Mounted> {
  const root = document.createElement('div');
  document.body.append(root);
  const client = createClient(host.transport);
  const wrap = (child: ComponentChild) => (
    <HostProvider client={client} store={store}>
      {child}
    </HostProvider>
  );
  await act(() => render(wrap(node), root));
  return {
    root,
    host,
    rerender: (next) => act(() => render(wrap(next), root)),
    unmount() {
      render(null, root);
      root.remove();
      client.dispose();
    },
  };
}

export async function press(
  element: Element,
  key: string,
  init: KeyboardEventInit = {},
): Promise<void> {
  await act(() => {
    element.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
    );
  });
}

export async function click(element: Element, init: MouseEventInit = {}): Promise<void> {
  await act(() => {
    element.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, ...init }),
    );
    element.dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, ...init }),
    );
    element.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }),
    );
  });
}

/** Give elements a layout size, which a test DOM does not have. */
export function fakeLayout(height: number): () => void {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => height,
  });
  return () => {
    if (original) Object.defineProperty(HTMLElement.prototype, 'clientHeight', original);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>)['clientHeight'];
  };
}
