/** Something that releases resources. The same shape as `vscode.Disposable`, without the class. */
export interface Disposable {
  dispose(): void;
}

/** Wrap a function as a {@link Disposable} that runs it once. */
export function toDisposable(fn: () => void): Disposable {
  let done = false;
  return {
    dispose() {
      if (done) return;
      done = true;
      fn();
    },
  };
}

/** The no-op {@link Disposable}. */
export const EMPTY_DISPOSABLE: Disposable = { dispose() {} };

/**
 * Holds disposables and disposes them together, newest first. Adding to a store that is already
 * disposed disposes the new item at once. One failing `dispose` does not stop the others: the first
 * error is rethrown after all ran.
 */
export class DisposableStore implements Disposable {
  private readonly items: Disposable[] = [];
  private disposed = false;

  get isDisposed(): boolean {
    return this.disposed;
  }

  add<T extends Disposable>(item: T): T {
    if (this.disposed) item.dispose();
    else this.items.push(item);
    return item;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    let firstError: unknown;
    let failed = false;
    for (const item of this.items.splice(0).reverse()) {
      try {
        item.dispose();
      } catch (error) {
        if (!failed) {
          failed = true;
          firstError = error;
        }
      }
    }
    if (failed) throw firstError;
  }
}
