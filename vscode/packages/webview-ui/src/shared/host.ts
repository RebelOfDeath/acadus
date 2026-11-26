// The webview's side of the channel to the extension host. E4's kit replaces this with the shared typed
// protocol; the message types of each webview stay in its folder.

/** What `acquireVsCodeApi()` returns. */
export interface VsCodeApi {
  postMessage: (message: unknown) => void;
  getState: () => unknown;
  setState: (state: unknown) => void;
}

declare function acquireVsCodeApi(): VsCodeApi;

let cached: VsCodeApi | undefined;

/** The editor's webview API. It can be acquired once per page, so the result is kept. */
export function vscodeApi(): VsCodeApi {
  cached ??= acquireVsCodeApi();
  return cached;
}

/** Call `listener` for each message the extension posts to this webview. Returns a function that stops it. */
export function onHostMessage<T>(listener: (message: T) => void): () => void {
  const handler = (event: MessageEvent): void => listener(event.data as T);
  window.addEventListener('message', handler);
  return () => window.removeEventListener('message', handler);
}
