import type { FormInit } from './types';

/** Host to webview. */
export type FormHostMessage =
  | { type: 'init'; init: FormInit }
  | { type: 'response'; id: number; result?: unknown; error?: string }
  /** The panel became visible again: forms that show state of the disk read it anew. */
  | { type: 'event'; name: 'refresh' };

/** Webview to host. */
export type FormWebviewMessage =
  | { type: 'ready' }
  | { type: 'submit'; values: unknown }
  | { type: 'cancel' }
  | { type: 'request'; id: number; name: string; args?: unknown };
