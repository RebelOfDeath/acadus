import {
  type AcadusEventMap,
  type AcadusEventName,
  type Disposable,
  type EmitArgs,
  type EventBus,
  type Logger,
  NULL_LOGGER,
  toDisposable,
} from '../contracts';

type Listener = (payload: never) => void;

/**
 * The in-process {@link EventBus}. Delivery is synchronous, in subscription order. A listener that throws
 * is logged and skipped. A listener added during delivery receives the next event.
 */
export class EventBusImpl implements EventBus, Disposable {
  private readonly listeners = new Map<AcadusEventName, Set<Listener>>();
  private disposed = false;

  constructor(private readonly log: Logger = NULL_LOGGER) {}

  emit<K extends AcadusEventName>(name: K, ...payload: EmitArgs<K>): void {
    if (this.disposed) return;
    const set = this.listeners.get(name);
    if (!set) return;
    for (const listener of [...set]) {
      if (!set.has(listener)) continue;
      try {
        (listener as (payload: unknown) => void)(payload[0]);
      } catch (error) {
        this.log.error(
          error instanceof Error ? error : `Listener of ${name} failed: ${String(error)}`,
        );
      }
    }
  }

  on<K extends AcadusEventName>(
    name: K,
    listener: (payload: AcadusEventMap[K]) => void,
  ): Disposable {
    if (this.disposed) return toDisposable(() => undefined);
    let set = this.listeners.get(name);
    if (!set) {
      set = new Set();
      this.listeners.set(name, set);
    }
    const entry = listener as unknown as Listener;
    set.add(entry);
    return toDisposable(() => {
      set.delete(entry);
    });
  }

  once<K extends AcadusEventName>(
    name: K,
    listener: (payload: AcadusEventMap[K]) => void,
  ): Disposable {
    const handle: Disposable = this.on(name, (payload) => {
      handle.dispose();
      listener(payload);
    });
    return handle;
  }

  /** Number of listeners for `name`, for tests and leak checks. */
  listenerCount(name: AcadusEventName): number {
    return this.listeners.get(name)?.size ?? 0;
  }

  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
  }
}
