/**
 * How a view declares its messages. Each view has one interface that extends {@link ProtocolSpec}:
 *
 * ```ts
 * export interface RunsProtocol extends ProtocolSpec {
 *   requests: { openLogs: { params: { runId: string }; result: boolean } };
 *   events: { state: RunsState };
 *   notifications: { ready: void };
 * }
 * ```
 *
 * `requests` are answered, `events` go from the host to the webview, `notifications` go the other way without
 * an answer. A `void` payload means the message carries nothing, and the call leaves the argument out.
 */
export interface ProtocolSpec {
  requests: object;
  events: object;
  notifications: object;
}

export type RequestName<P extends ProtocolSpec> = keyof P['requests'] & string;
export type EventName<P extends ProtocolSpec> = keyof P['events'] & string;
export type NotificationName<P extends ProtocolSpec> = keyof P['notifications'] & string;

type Entry<T, K extends PropertyKey> = K extends keyof T ? T[K] : never;

export type RequestParams<P extends ProtocolSpec, K extends RequestName<P>> =
  Entry<P['requests'], K> extends { params: infer A } ? A : never;
export type RequestResult<P extends ProtocolSpec, K extends RequestName<P>> =
  Entry<P['requests'], K> extends { result: infer R } ? R : never;
export type EventPayload<P extends ProtocolSpec, K extends EventName<P>> = Entry<P['events'], K>;
export type NotificationPayload<P extends ProtocolSpec, K extends NotificationName<P>> = Entry<
  P['notifications'],
  K
>;

/** The call arguments for a payload: none for `void`, one otherwise. */
export type PayloadArgs<T> = [T] extends [void] ? [] : [payload: T];

/** The handlers a host registers for the requests of a view. */
export type RequestHandlers<P extends ProtocolSpec> = {
  [K in RequestName<P>]: (
    params: RequestParams<P, K>,
  ) => Promise<RequestResult<P, K>> | RequestResult<P, K>;
};

/** The handlers a host registers for the notifications of a view. Any may be left out. */
export type NotificationHandlers<P extends ProtocolSpec> = {
  [K in NotificationName<P>]?: (payload: NotificationPayload<P, K>) => void;
};

/** Messages every Acadus view understands, merged into each view's own protocol with {@link CommonProtocol}. */
export interface CommonProtocol {
  requests: {
    /**
     * Run a command of the extension (`acadus.*`) or one of a short allow list of editor commands. The host
     * refuses any other id, so a webview cannot run arbitrary commands.
     */
    command: { params: { id: string; args?: readonly unknown[] }; result: unknown };
  };
  events: {
    /** A one-line message for the user, shown as a toast by the view. */
    toast: { level: 'info' | 'warning' | 'error'; message: string };
    /** Move focus into the view (the `acadus.searchZoteroLibrary` command uses it for the search box). */
    focus: { target?: string };
  };
  notifications: {
    /** Always the first message of a webview. The host answers by pushing the state of the view. */
    ready: void;
    /** The webview caught an error it could not show. */
    error: { message: string; stack?: string };
  };
}

/** A protocol with the messages every view understands added. Declare a view's protocol with it. */
export interface WithCommon<P extends ProtocolSpec> {
  requests: P['requests'] & CommonProtocol['requests'];
  events: P['events'] & CommonProtocol['events'];
  notifications: P['notifications'] & CommonProtocol['notifications'];
}
