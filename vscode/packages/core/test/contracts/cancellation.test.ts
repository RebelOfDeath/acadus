import { describe, expect, it, vi } from 'vitest';
import {
  CancelledError,
  CancellationTokenSource,
  DisposableStore,
  isCancellation,
  NEVER_CANCELLED,
  NO_OPERATION,
  operation,
  throwIfCancelled,
  toDisposable,
} from '../../src/contracts';

describe('CancellationTokenSource', () => {
  it('starts uncancelled and cancels once, calling each listener once', () => {
    const source = new CancellationTokenSource();
    const listener = vi.fn();
    source.token.onCancellationRequested(listener);
    expect(source.token.isCancellationRequested).toBe(false);
    source.cancel();
    source.cancel();
    expect(source.token.isCancellationRequested).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('calls a listener added after cancellation at once', () => {
    const source = new CancellationTokenSource();
    source.cancel();
    const listener = vi.fn();
    source.token.onCancellationRequested(listener);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('stops calling a listener that was disposed', () => {
    const source = new CancellationTokenSource();
    const listener = vi.fn();
    source.token.onCancellationRequested(listener).dispose();
    source.cancel();
    expect(listener).not.toHaveBeenCalled();
  });

  it('keeps calling the other listeners when one throws', () => {
    const source = new CancellationTokenSource();
    const second = vi.fn();
    source.token.onCancellationRequested(() => {
      throw new Error('boom');
    });
    source.token.onCancellationRequested(second);
    expect(() => source.cancel()).not.toThrow();
    expect(second).toHaveBeenCalled();
  });

  it('follows a parent token', () => {
    const parent = new CancellationTokenSource();
    const child = new CancellationTokenSource(parent.token);
    parent.cancel();
    expect(child.token.isCancellationRequested).toBe(true);
  });

  it('is cancelled from the start when the parent already is', () => {
    const parent = new CancellationTokenSource();
    parent.cancel();
    expect(new CancellationTokenSource(parent.token).token.isCancellationRequested).toBe(true);
  });

  it('does not cancel the parent when the child cancels', () => {
    const parent = new CancellationTokenSource();
    const child = new CancellationTokenSource(parent.token);
    child.cancel();
    expect(parent.token.isCancellationRequested).toBe(false);
  });

  it('passes thisArgs and collects the handle in disposables', () => {
    const source = new CancellationTokenSource();
    const seen: unknown[] = [];
    const context = { name: 'ctx' };
    const bag: { dispose(): void }[] = [];
    source.token.onCancellationRequested(
      function (this: unknown) {
        seen.push(this);
      },
      context,
      bag,
    );
    expect(bag).toHaveLength(1);
    source.cancel();
    expect(seen).toEqual([context]);
  });
});

describe('cancellation helpers', () => {
  it('throwIfCancelled throws CancelledError only for a cancelled token', () => {
    const source = new CancellationTokenSource();
    expect(() => throwIfCancelled(source.token)).not.toThrow();
    expect(() => throwIfCancelled(undefined)).not.toThrow();
    source.cancel();
    expect(() => throwIfCancelled(source.token)).toThrow(CancelledError);
  });

  it('isCancellation recognises our error and AbortError', () => {
    expect(isCancellation(new CancelledError())).toBe(true);
    const abort = new Error('x');
    abort.name = 'AbortError';
    expect(isCancellation(abort)).toBe(true);
    expect(isCancellation(new Error('other'))).toBe(false);
    expect(isCancellation('string')).toBe(false);
  });

  it('NEVER_CANCELLED never cancels and NO_OPERATION is inert', () => {
    expect(NEVER_CANCELLED.isCancellationRequested).toBe(false);
    NEVER_CANCELLED.onCancellationRequested(() => undefined).dispose();
    NO_OPERATION.progress.report({ message: 'ignored' });
    expect(operation({}).token).toBe(NEVER_CANCELLED);
  });
});

describe('DisposableStore', () => {
  it('disposes newest first, once', () => {
    const order: number[] = [];
    const store = new DisposableStore();
    store.add(toDisposable(() => order.push(1)));
    store.add(toDisposable(() => order.push(2)));
    store.dispose();
    store.dispose();
    expect(order).toEqual([2, 1]);
  });

  it('disposes an item added after disposal at once', () => {
    const store = new DisposableStore();
    store.dispose();
    const fn = vi.fn();
    store.add(toDisposable(fn));
    expect(fn).toHaveBeenCalled();
  });

  it('runs every dispose and rethrows the first error', () => {
    const store = new DisposableStore();
    const ran: string[] = [];
    store.add(toDisposable(() => ran.push('a')));
    store.add(
      toDisposable(() => {
        ran.push('b');
        throw new Error('first');
      }),
    );
    store.add(
      toDisposable(() => {
        ran.push('c');
        throw new Error('second');
      }),
    );
    expect(() => store.dispose()).toThrow('second');
    expect(ran).toEqual(['c', 'b', 'a']);
  });

  it('toDisposable runs its function once', () => {
    const fn = vi.fn();
    const d = toDisposable(fn);
    d.dispose();
    d.dispose();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
