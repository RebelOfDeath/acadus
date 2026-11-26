import { createContext, type ComponentChildren } from 'preact';
import { useCallback, useContext, useEffect, useRef, useState } from 'preact/hooks';
import type {
  CommonProtocol,
  EventName,
  EventPayload,
  ProtocolClient,
  ProtocolSpec,
} from '../protocol';

/** A protocol with the messages every view understands added. Declare a view's protocol with it. */
export interface WithCommon<P extends ProtocolSpec> {
  requests: P['requests'] & CommonProtocol['requests'];
  events: P['events'] & CommonProtocol['events'];
  notifications: P['notifications'] & CommonProtocol['notifications'];
}

/** What a page keeps across the editor hiding and showing it (the editor's `getState` and `setState`). */
export interface PageStateStore {
  get(): Record<string, unknown>;
  set(value: Record<string, unknown>): void;
}

interface HostValue {
  readonly client: ProtocolClient<WithCommon<ProtocolSpec>>;
  readonly store: PageStateStore;
}

const HostContext = createContext<HostValue | undefined>(undefined);

export function HostProvider(props: {
  /** A `ProtocolClient` of the view's protocol. */
  client: object;
  store: PageStateStore;
  children: ComponentChildren;
}) {
  const value = useRef<HostValue>({
    client: props.client as HostValue['client'],
    store: props.store,
  });
  return <HostContext.Provider value={value.current}>{props.children}</HostContext.Provider>;
}

function useHost(): HostValue {
  const host = useContext(HostContext);
  if (!host) throw new Error('The page was not started with bootstrapView.');
  return host;
}

/** The protocol client of the page, typed with the protocol of the view. */
export function useClient<P extends ProtocolSpec>(): ProtocolClient<WithCommon<P>> {
  return useHost().client as unknown as ProtocolClient<WithCommon<P>>;
}

/**
 * The latest payload of a host event, or `initial` before the first one. A view's main event is its whole
 * state, so this is how most views get their data.
 */
export function useHostEvent<
  P extends ProtocolSpec,
  K extends EventName<WithCommon<P>>,
  T = undefined,
>(name: K, initial?: T): EventPayload<WithCommon<P>, K> | T {
  const client = useClient<P>();
  const [value, setValue] = useState<EventPayload<WithCommon<P>, K> | T>(initial as T);
  useEffect(() => client.on(name, (payload) => setValue(payload)), [client, name]);
  return value;
}

/** Run `listener` for every event `name`. The latest listener is used, so it may close over state. */
export function useHostListener<P extends ProtocolSpec, K extends EventName<WithCommon<P>>>(
  name: K,
  listener: (payload: EventPayload<WithCommon<P>, K>) => void,
): void {
  const client = useClient<P>();
  const latest = useRef(listener);
  latest.current = listener;
  useEffect(() => client.on(name, (payload) => latest.current(payload)), [client, name]);
}

/** Runs a command of the extension through the host. A failure is reported to the host log, not thrown. */
export function useCommand(): (id: string, ...args: unknown[]) => void {
  const client = useClient<ProtocolSpec>();
  return useCallback(
    (id: string, ...args: unknown[]) => {
      client.request('command', { id, args }).catch((error: unknown) => {
        client.notify('error', { message: error instanceof Error ? error.message : String(error) });
      });
    },
    [client],
  );
}

/**
 * State that survives the view being hidden and shown again (the editor discards a hidden webview). Values
 * must be JSON. `key` names the value, so one page can keep several.
 */
export function usePersistedState<T>(key: string, initial: T): [T, (next: T) => void] {
  const { store } = useHost();
  const [value, setValue] = useState<T>(() => {
    const saved = store.get()[key];
    return saved === undefined ? initial : (saved as T);
  });
  const update = useCallback(
    (next: T) => {
      setValue(next);
      store.set({ ...store.get(), [key]: next });
    },
    [store, key],
  );
  return [value, update];
}
