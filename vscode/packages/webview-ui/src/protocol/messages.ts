/**
 * The envelope of every message between the extension host and an Acadus webview. One shape for all
 * views; what travels inside is typed per view by a {@link ProtocolSpec} (see `spec.ts`).
 *
 * - A webview sends a `request` and the host answers with the `response` of the same `id`.
 * - A webview sends a `notify` for things that need no answer (the first one is always `ready`).
 * - The host pushes an `event` (the state of the view, a toast, a focus request).
 *
 * This file has no dependency on the DOM or on the editor API, so the extension and the webviews import it alike.
 */

export interface RequestMessage {
  readonly type: 'request';
  readonly id: number;
  readonly method: string;
  readonly params?: unknown;
}

export interface ProtocolError {
  readonly message: string;
  /** A short machine-readable reason, for example `unknown-method` or `cancelled`. */
  readonly code?: string;
}

export type ResponseMessage =
  | { readonly type: 'response'; readonly id: number; readonly ok: true; readonly result?: unknown }
  | {
      readonly type: 'response';
      readonly id: number;
      readonly ok: false;
      readonly error: ProtocolError;
    };

/** Host to webview. */
export interface EventMessage {
  readonly type: 'event';
  readonly name: string;
  readonly payload?: unknown;
}

/** Webview to host, no answer. */
export interface NotifyMessage {
  readonly type: 'notify';
  readonly name: string;
  readonly payload?: unknown;
}

export type WebviewToHostMessage = RequestMessage | NotifyMessage;
export type HostToWebviewMessage = ResponseMessage | EventMessage;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Whether `value` is a message a webview may send. Everything that comes from a webview is untrusted data. */
export function isWebviewToHost(value: unknown): value is WebviewToHostMessage {
  if (!isRecord(value)) return false;
  if (value['type'] === 'request') {
    return Number.isSafeInteger(value['id']) && typeof value['method'] === 'string';
  }
  if (value['type'] === 'notify') return typeof value['name'] === 'string';
  return false;
}

/** Whether `value` is a message the host may send. */
export function isHostToWebview(value: unknown): value is HostToWebviewMessage {
  if (!isRecord(value)) return false;
  if (value['type'] === 'event') return typeof value['name'] === 'string';
  if (value['type'] !== 'response' || !Number.isSafeInteger(value['id'])) return false;
  if (value['ok'] === true) return true;
  return (
    value['ok'] === false &&
    isRecord(value['error']) &&
    typeof value['error']['message'] === 'string'
  );
}
