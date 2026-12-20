import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'preact/test-utils';
import { useState } from 'preact/hooks';
import {
  bootstrapView,
  useClient,
  useCommand,
  useHostEvent,
  usePersistedState,
  type RunningView,
} from '../../src/kit';
import type { ProtocolSpec } from '../../src/protocol';
import { fakeHost, memoryStore } from '../helpers';

interface Demo extends ProtocolSpec {
  requests: { count: { params: void; result: number } };
  events: { state: { title: string } };
  notifications: Record<string, never>;
}

function App() {
  const state = useHostEvent<Demo, 'state', { title: string }>('state', { title: 'waiting' });
  const run = useCommand();
  const client = useClient<Demo>();
  const [saved, setSaved] = usePersistedState('n', 0);
  const [answer, setAnswer] = useState<number | undefined>();
  return (
    <div>
      <h1>{state.title}</h1>
      <button id="cmd" onClick={() => run('acadus.reindexProject', 1)}>
        run
      </button>
      <button id="ask" onClick={() => void client.request('count').then(setAnswer)}>
        ask
      </button>
      <button id="save" onClick={() => setSaved(saved + 1)}>
        {saved}
      </button>
      <output>{answer}</output>
    </div>
  );
}

let running: RunningView<Demo> | undefined;
let root: HTMLElement;

beforeEach(() => {
  document.body.replaceChildren();
  root = document.createElement('div');
  document.body.append(root);
});
afterEach(() => running?.unmount());

describe('bootstrapView', () => {
  it('mounts the app, sends ready, and shows the state the host pushes', async () => {
    const host = fakeHost();
    await act(() => {
      running = bootstrapView<Demo>(App, { root, transport: host.transport, store: memoryStore() });
    });
    expect(host.sent[0]).toMatchObject({ type: 'notify', name: 'ready' });
    expect(root.querySelector('h1')?.textContent).toBe('waiting');
    await act(() => host.receive({ type: 'event', name: 'state', payload: { title: 'Iris' } }));
    expect(root.querySelector('h1')?.textContent).toBe('Iris');
  });

  it('shows the state of a host that answers ready before the page has subscribed', async () => {
    const host = fakeHost();
    // A host that answers at once, inside the call that sends `ready`.
    const transport = {
      ...host.transport,
      postMessage: (message: Parameters<typeof host.transport.postMessage>[0]) => {
        host.transport.postMessage(message);
        if (message.type === 'notify' && message.name === 'ready') {
          host.receive({ type: 'event', name: 'state', payload: { title: 'Answered at once' } });
        }
      },
    };
    await act(() => {
      running = bootstrapView<Demo>(App, { root, transport, store: memoryStore() });
    });
    expect(root.querySelector('h1')?.textContent).toBe('Answered at once');
  });

  it('runs commands through the host with their arguments', async () => {
    const host = fakeHost();
    await act(() => {
      running = bootstrapView<Demo>(App, { root, transport: host.transport, store: memoryStore() });
    });
    await act(() => (root.querySelector('#cmd') as HTMLElement).click());
    expect(host.lastRequest('command')?.params).toEqual({ id: 'acadus.reindexProject', args: [1] });
  });

  it('reports a failed command to the host instead of throwing', async () => {
    const host = fakeHost();
    await act(() => {
      running = bootstrapView<Demo>(App, { root, transport: host.transport, store: memoryStore() });
    });
    await act(() => (root.querySelector('#cmd') as HTMLElement).click());
    const request = host.lastRequest('command');
    await act(() =>
      host.receive({
        type: 'response',
        id: request?.id,
        ok: false,
        error: { message: 'Unknown command.' },
      }),
    );
    expect(host.sent.at(-1)).toMatchObject({
      type: 'notify',
      name: 'error',
      payload: { message: 'Unknown command.' },
    });
  });

  it('answers a request through the typed client', async () => {
    const host = fakeHost();
    await act(() => {
      running = bootstrapView<Demo>(App, { root, transport: host.transport, store: memoryStore() });
    });
    await act(() => (root.querySelector('#ask') as HTMLElement).click());
    await act(async () => {
      host.receive({ type: 'response', id: host.lastRequest('count')?.id, ok: true, result: 42 });
      await Promise.resolve();
    });
    expect(root.querySelector('output')?.textContent).toBe('42');
  });

  it('keeps persisted state in the store and reads it back on the next start', async () => {
    const host = fakeHost();
    const store = memoryStore();
    await act(() => {
      running = bootstrapView<Demo>(App, { root, transport: host.transport, store });
    });
    await act(() => (root.querySelector('#save') as HTMLElement).click());
    expect(store.get()['n']).toBe(1);
    running?.unmount();
    await act(() => {
      running = bootstrapView<Demo>(App, { root, transport: host.transport, store });
    });
    expect(root.querySelector('#save')?.textContent).toBe('1');
  });

  it('shows a plain message and reports when the app throws', async () => {
    const host = fakeHost();
    function Broken(): never {
      throw new Error('boom');
    }
    await act(() => {
      running = bootstrapView<Demo>(Broken, {
        root,
        transport: host.transport,
        store: memoryStore(),
      });
    });
    expect(root.textContent).toContain('could not be shown');
    expect(host.sent.some((m) => m.type === 'notify' && m.name === 'error')).toBe(true);
  });
});
