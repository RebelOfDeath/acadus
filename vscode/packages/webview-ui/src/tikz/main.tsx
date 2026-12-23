import '../kit/kit.css';
import './tikz.css';
import { render } from 'preact';
import { type AcadusHost, connectHost } from './host';
import { loadEngine } from './engine';
import { App } from './shell/App';
import { Store } from './store';

export type { AcadusHost } from './host';

export interface MountOptions {
  /** The host connection. Default: `window.acadusHost`, else VS Code's webview API. */
  host?: AcadusHost;
}

/** Starts the diagram editor in `root`. Returns a function that removes it. */
export function mount(root: HTMLElement, options: MountOptions = {}): () => void {
  const connection = connectHost(options.host);
  let store: Store | undefined;
  let gone = false;
  root.textContent = 'Loading the editor.';
  loadEngine().then(
    (engine) => {
      if (gone) return;
      store = new Store(connection.transport, engine);
      root.textContent = '';
      render(<App store={store} page={connection.store} />, root);
      store.start();
    },
    (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      root.textContent = `The diagram editor could not load: ${message}`;
      connection.transport.postMessage({ type: 'notify', name: 'error', payload: { message } });
    },
  );
  return () => {
    gone = true;
    render(null, root);
    store?.dispose();
  };
}

const root = document.getElementById('root');
if (root && !root.hasAttribute('data-manual')) mount(root);
