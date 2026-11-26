import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createClient,
  isHostToWebview,
  isWebviewToHost,
  RequestFailed,
  type ProtocolSpec,
} from '../../src/protocol';
import { fakeHost } from '../helpers';

interface Demo extends ProtocolSpec {
  requests: {
    double: { params: { n: number }; result: number };
    ping: { params: void; result: string };
  };
  events: { state: { value: number }; cleared: void };
  notifications: { ready: void; picked: { id: string } };
}

afterEach(() => vi.useRealTimers());

describe('protocol client', () => {
  it('sends a request with an increasing id and resolves with the matching response', async () => {
    const host = fakeHost();
    const client = createClient<Demo>(host.transport);
    const first = client.request('double', { n: 2 });
    const second = client.request('ping');
    expect(host.sent.map((m) => (m.type === 'request' ? [m.id, m.method] : []))).toEqual([
      [1, 'double'],
      [2, 'ping'],
    ]);
    // Answers may arrive in any order.
    host.receive({ type: 'response', id: 2, ok: true, result: 'pong' });
    host.receive({ type: 'response', id: 1, ok: true, result: 4 });
    await expect(first).resolves.toBe(4);
    await expect(second).resolves.toBe('pong');
  });

  it('rejects with the message and code of an error response', async () => {
    const host = fakeHost();
    const client = createClient<Demo>(host.transport);
    const promise = client.request('ping');
    host.receive({
      type: 'response',
      id: 1,
      ok: false,
      error: { message: 'No logs.', code: 'no-logs' },
    });
    await expect(promise).rejects.toMatchObject({ message: 'No logs.', code: 'no-logs' });
    await expect(promise).rejects.toBeInstanceOf(RequestFailed);
  });

  it('fails a request nobody answers after the timeout and ignores a late answer', async () => {
    vi.useFakeTimers();
    const host = fakeHost();
    const client = createClient<Demo>(host.transport, { timeoutMs: 1000 });
    const promise = client.request('ping');
    const assertion = expect(promise).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
    host.receive({ type: 'response', id: 1, ok: true, result: 'late' });
  });

  it('calls event listeners with the payload and stops after unsubscribe', () => {
    const host = fakeHost();
    const client = createClient<Demo>(host.transport);
    const seen: number[] = [];
    const off = client.on('state', (payload) => seen.push(payload.value));
    host.receive({ type: 'event', name: 'state', payload: { value: 1 } });
    off();
    host.receive({ type: 'event', name: 'state', payload: { value: 2 } });
    expect(seen).toEqual([1]);
  });

  it('sends notifications without a payload argument when the payload is void', () => {
    const host = fakeHost();
    const client = createClient<Demo>(host.transport);
    client.notify('ready');
    client.notify('picked', { id: 'a' });
    expect(host.sent).toEqual([
      { type: 'notify', name: 'ready', payload: undefined },
      { type: 'notify', name: 'picked', payload: { id: 'a' } },
    ]);
  });

  it('ignores messages that are not part of the protocol', () => {
    const host = fakeHost();
    const client = createClient<Demo>(host.transport);
    const seen: unknown[] = [];
    client.on('state', (payload) => seen.push(payload));
    host.receive('hello');
    host.receive(null);
    host.receive({ type: 'event' });
    host.receive({ type: 'response', id: 'x' });
    expect(seen).toEqual([]);
  });

  it('fails waiting requests on dispose and refuses new ones', async () => {
    const host = fakeHost();
    const client = createClient<Demo>(host.transport);
    const waiting = client.request('ping');
    client.dispose();
    await expect(waiting).rejects.toMatchObject({ code: 'closed' });
    await expect(client.request('ping')).rejects.toMatchObject({ code: 'closed' });
    client.notify('ready');
    expect(host.sent).toHaveLength(1);
  });
});

describe('message guards', () => {
  it('accepts well-formed webview messages and refuses the rest', () => {
    expect(isWebviewToHost({ type: 'request', id: 1, method: 'x' })).toBe(true);
    expect(isWebviewToHost({ type: 'notify', name: 'ready' })).toBe(true);
    expect(isWebviewToHost({ type: 'request', id: 1.5, method: 'x' })).toBe(false);
    expect(isWebviewToHost({ type: 'request', id: 1 })).toBe(false);
    expect(isWebviewToHost({ type: 'notify' })).toBe(false);
    expect(isWebviewToHost({ type: 'event', name: 'x' })).toBe(false);
    expect(isWebviewToHost(undefined)).toBe(false);
    expect(isWebviewToHost('text')).toBe(false);
  });

  it('accepts well-formed host messages and refuses the rest', () => {
    expect(isHostToWebview({ type: 'event', name: 'state' })).toBe(true);
    expect(isHostToWebview({ type: 'response', id: 1, ok: true })).toBe(true);
    expect(isHostToWebview({ type: 'response', id: 1, ok: false, error: { message: 'x' } })).toBe(
      true,
    );
    expect(isHostToWebview({ type: 'response', id: 1, ok: false })).toBe(false);
    expect(isHostToWebview({ type: 'response', id: 1 })).toBe(false);
    expect(isHostToWebview({ type: 'notify', name: 'x' })).toBe(false);
  });
});
