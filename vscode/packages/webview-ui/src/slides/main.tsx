import '../kit/kit.css';
import '../tikz/tikz.css';
import '../tikz/panels/panels.css';
import './slides.css';
import { render } from 'preact';
import { type AcadusHost, connectHost } from '../tikz/host';
import { App } from './App';
import { markSource, parseDeck, parseMarks } from './engine';
import { Store } from './store';

export type { AcadusHost } from '../tikz/host';

export interface MountOptions {
  /** The host connection. Default: `window.acadusHost`, else VS Code's webview API. */
  host?: AcadusHost;
}

/** Starts the slide editor in `root`. Returns a function that removes it. */
export function mount(root: HTMLElement, options: MountOptions = {}): () => void {
  const connection = connectHost(options.host);
  const store = new Store(connection.transport, { engine: { parseDeck, markSource, parseMarks } });
  root.textContent = '';
  render(<App store={store} page={connection.store} />, root);
  store.start();
  return () => {
    store.flush();
    render(null, root);
    store.dispose();
  };
}

const root = document.getElementById('root');
if (root && !root.hasAttribute('data-manual')) mount(root);
