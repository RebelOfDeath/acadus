import type { FormHostMessage, FormWebviewMessage } from './protocol';

/** Requests from a form to the extension, answered by message id. */
export interface FormRpc {
  request: <T>(name: string, args?: unknown) => Promise<T>;
  /** Pass every host message to this so answers find their request. */
  handle: (message: FormHostMessage) => void;
}

export function createRpc(post: (message: FormWebviewMessage) => void): FormRpc {
  let next = 1;
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  return {
    request<T>(name: string, args?: unknown): Promise<T> {
      const id = next++;
      return new Promise<T>((resolve, reject) => {
        pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
        post({ type: 'request', id, name, ...(args !== undefined ? { args } : {}) });
      });
    },
    handle(message) {
      if (message.type !== 'response') return;
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      if (message.error !== undefined) entry.reject(new Error(message.error));
      else entry.resolve(message.result);
    },
  };
}
