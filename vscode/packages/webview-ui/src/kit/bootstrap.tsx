import { render } from 'preact';
import { Component, type ComponentChildren, type ComponentType } from 'preact';
import {
  createClient,
  type MessageTransport,
  type ProtocolClient,
  type ProtocolSpec,
  type WithCommon,
} from '../protocol';
import { HostProvider, type PageStateStore } from './host';
import { LiveRegion } from './components/LiveRegion';
import { Toasts } from './components/Toasts';

/** The part of `acquireVsCodeApi()` the kit uses. */
export interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

let cachedApi: VsCodeApi | undefined;

/** The editor's webview API. It can be acquired once per page, so the kit keeps it. */
export function getVsCodeApi(): VsCodeApi {
  cachedApi ??= acquireVsCodeApi();
  return cachedApi;
}

class ErrorBoundary extends Component<{
  onError(error: unknown): void;
  children?: ComponentChildren;
}> {
  override state = { failed: false };

  override componentDidCatch(error: unknown): void {
    this.setState({ failed: true });
    this.props.onError(error);
  }

  override render() {
    if (this.state.failed) {
      return (
        <p class="acadus-empty" role="alert">
          This view could not be shown. See the Acadus output for details.
        </p>
      );
    }
    return this.props.children;
  }
}

export interface BootstrapOptions {
  /** Where to mount. Default: the element with id `root`. */
  root?: HTMLElement;
  /** The connection to the host. Default: the editor's webview API. */
  transport?: MessageTransport;
  /** Where the page keeps its state. Default: the editor's `getState` and `setState`. */
  store?: PageStateStore;
}

export interface RunningView<P extends ProtocolSpec> {
  readonly client: ProtocolClient<WithCommon<P>>;
  unmount(): void;
}

function defaultTransport(): MessageTransport {
  const api = getVsCodeApi();
  return {
    postMessage: (message) => api.postMessage(message),
    onMessage(listener) {
      const handler = (event: MessageEvent) => listener(event.data);
      window.addEventListener('message', handler);
      return () => window.removeEventListener('message', handler);
    },
  };
}

function defaultStore(): PageStateStore {
  const api = getVsCodeApi();
  return {
    get() {
      const state = api.getState();
      return typeof state === 'object' && state !== null ? (state as Record<string, unknown>) : {};
    },
    set: (value) => api.setState(value),
  };
}

/**
 * Starts a webview page: connects to the host, mounts `App`, and sends `ready`, to which the host answers with
 * the state of the view. Errors that escape the app are sent to the host log.
 */
export function bootstrapView<P extends ProtocolSpec>(
  App: ComponentType,
  options: BootstrapOptions = {},
): RunningView<P> {
  const root = options.root ?? document.getElementById('root');
  if (!root) throw new Error('The page has no element with id "root".');
  const transport = options.transport ?? defaultTransport();
  const store = options.store ?? defaultStore();
  const client = createClient<WithCommon<P>>(transport);
  const asCommon = client as unknown as ProtocolClient<WithCommon<ProtocolSpec>>;

  const report = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    asCommon.notify(
      'error',
      error instanceof Error && error.stack ? { message, stack: error.stack } : { message },
    );
  };
  const onError = (event: ErrorEvent) => report(event.error ?? event.message);
  const onRejection = (event: PromiseRejectionEvent) => report(event.reason);
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);

  render(
    <HostProvider client={client} store={store}>
      <LiveRegion />
      <ErrorBoundary onError={report}>
        <App />
      </ErrorBoundary>
      <Toasts />
    </HostProvider>,
    root,
  );
  asCommon.notify('ready');

  return {
    client,
    unmount() {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
      render(null, root);
      client.dispose();
    },
  };
}
