import { type Disposable, EMPTY_DISPOSABLE, toDisposable } from './disposable';

/**
 * A subscription function, the same shape as `vscode.Event<T>`. Calling it adds a listener and returns
 * the handle that removes it.
 */
export type Event<T> = (
  listener: (event: T) => unknown,
  thisArgs?: unknown,
  disposables?: Disposable[],
) => Disposable;

/**
 * Tells long work to stop. Structurally compatible with `vscode.CancellationToken`, so a token from the
 * editor can be passed where core expects one.
 */
export interface CancellationToken {
  readonly isCancellationRequested: boolean;
  /** Fires once, when cancellation is requested. A listener added after that is called at once. */
  readonly onCancellationRequested: Event<unknown>;
}

/** A token that is never cancelled. */
export const NEVER_CANCELLED: CancellationToken = Object.freeze({
  isCancellationRequested: false,
  onCancellationRequested: () => EMPTY_DISPOSABLE,
});

/** Thrown by {@link throwIfCancelled} and by operations that stop because their token was cancelled. */
export class CancelledError extends Error {
  constructor(message = 'The operation was cancelled.') {
    super(message);
    this.name = 'CancelledError';
  }
}

/** True for a {@link CancelledError}, and for the `AbortError` that Node and the editor throw. */
export function isCancellation(error: unknown): boolean {
  return (
    error instanceof CancelledError ||
    (error instanceof Error && (error.name === 'AbortError' || error.name === 'Canceled'))
  );
}

/** Throw {@link CancelledError} when `token` has been cancelled. Call between steps of long work. */
export function throwIfCancelled(token: CancellationToken | undefined): void {
  if (token?.isCancellationRequested) throw new CancelledError();
}

/** Creates a token and cancels it on request. Compatible in shape with `vscode.CancellationTokenSource`. */
export class CancellationTokenSource implements Disposable {
  private cancelled = false;
  private readonly listeners = new Set<(event: unknown) => unknown>();
  private parentSubscription: Disposable | undefined;

  /** A source that is cancelled when `parent` is, and can also be cancelled on its own. */
  constructor(parent?: CancellationToken) {
    if (parent) {
      if (parent.isCancellationRequested) this.cancelled = true;
      else this.parentSubscription = parent.onCancellationRequested(() => this.cancel());
    }
  }

  readonly token: CancellationToken = this.createToken();

  private createToken(): CancellationToken {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const source = this;
    return {
      get isCancellationRequested() {
        return source.cancelled;
      },
      onCancellationRequested(listener, thisArgs, disposables) {
        if (source.cancelled) {
          listener.call(thisArgs, undefined);
          return EMPTY_DISPOSABLE;
        }
        const bound = (event: unknown) => listener.call(thisArgs, event);
        source.listeners.add(bound);
        const handle = toDisposable(() => source.listeners.delete(bound));
        disposables?.push(handle);
        return handle;
      },
    };
  }

  cancel(): void {
    if (this.cancelled) return;
    this.cancelled = true;
    const listeners = [...this.listeners];
    this.listeners.clear();
    for (const listener of listeners) {
      try {
        listener(undefined);
      } catch {
        // A failing listener must not stop the others.
      }
    }
  }

  dispose(): void {
    this.parentSubscription?.dispose();
    this.listeners.clear();
  }
}
