import { useEffect, useState } from 'preact/hooks';
import type { ViewerUiState } from '../PdfViewer';

/** What the chrome (toolbar, banner, status card) shows. The page column is not part of it. */
export interface AppState {
  ui: ViewerUiState;
  canCompile: boolean;
  canSync: boolean;
  followCaret: boolean;
  stale: boolean;
  compiling: boolean;
  /** An empty-state or error card in place of the pages. */
  status: { kind: 'info' | 'error'; text: string; log?: string } | undefined;
  /** The compile failed: an error card with the log (MAN-58). */
  compileError: { summary: string; log: string } | undefined;
  /** The document needs fonts or character maps that Acadus does not ship (decision L18). */
  needsData: string | undefined;
  toast: string | undefined;
  hint: string | undefined;
  findOpen: boolean;
}

export const initialState: AppState = {
  ui: {
    pages: 0,
    page: 0,
    zoomMode: 'width',
    scale: 1,
    find: { query: '', matchCase: false, count: 0, current: undefined, searching: false },
  },
  canCompile: false,
  canSync: false,
  followCaret: true,
  stale: false,
  compiling: false,
  // The first thing a viewer says, until the host answers with the document or with why there is none (MAN-54).
  status: { kind: 'info', text: 'Resolving PDF…' },
  compileError: undefined,
  needsData: undefined,
  toast: undefined,
  hint: undefined,
  findOpen: false,
};

/** A minimal observable store, enough for two Preact roots (the chrome and the overlay) to share state. */
export class Store<T> {
  private listeners = new Set<(s: T) => void>();
  constructor(private state: T) {}
  get(): T {
    return this.state;
  }
  set(patch: Partial<T>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l(this.state);
  }
  subscribe(l: (s: T) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

export function useStore<T>(store: Store<T>): T {
  const [state, setState] = useState(store.get());
  useEffect(() => {
    setState(store.get());
    return store.subscribe(setState);
  }, [store]);
  return state;
}
