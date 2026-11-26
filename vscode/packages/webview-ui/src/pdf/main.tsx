import './viewer.css';
import './ui/elements';
import * as pdfjs from 'pdfjs-dist';
import { render } from 'preact';
import { chooseRestore } from './model/viewState';
import { clickToPdfPoint, isSyncModifier } from './model/syncMath';
import { ensureWorker, fetchBytes, openPdf } from './loader';
import { PdfViewer, type PdfjsApi } from './PdfViewer';
import type {
  HostCommand,
  HostToWebview,
  LoadTimes,
  ViewState,
  ViewerCommand,
  WebviewToHost,
} from './protocol';
import { Banners, FindBar, Overlay, Toolbar, type Actions } from './ui/Chrome';
import { NEEDS_DATA_TEXT } from './model/errors';
import { TEXT } from './ui/texts';
import { initialState, Store, type AppState } from './ui/store';

declare function acquireVsCodeApi(): {
  postMessage(message: WebviewToHost): void;
  getState(): unknown;
  setState(state: unknown): void;
};

const scriptStart = Date.now();
const vscode = acquireVsCodeApi();
const post = (m: WebviewToHost): void => vscode.postMessage(m);

// Surface CSP violations and errors in the host log; the webview console is hard to reach.
document.addEventListener('securitypolicyviolation', (e) =>
  post({ type: 'log', message: `CSP violation: ${e.violatedDirective} blocked ${e.blockedURI}` }),
);
window.addEventListener('error', (e) =>
  post({ type: 'error', message: `window error: ${e.message}` }),
);
window.addEventListener('unhandledrejection', (e) =>
  post({
    type: 'error',
    message: `unhandled rejection: ${String((e.reason as Error | undefined)?.message ?? e.reason)}`,
  }),
);

const isMac = /Mac|iPhone|iPad/.test(navigator.platform) || /Mac OS X/.test(navigator.userAgent);

const store = new Store<AppState>(initialState);
const viewerEl = document.getElementById('viewer') as HTMLElement;
const pagesEl = document.getElementById('pages') as HTMLElement;

let pdfPath = '';
let resourceBase = '';
let loadSeq = 0;
let lastTimes: Partial<LoadTimes> = {};
let toastTimer: number | undefined;

function toast(text: string): void {
  store.set({ toast: text });
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => store.set({ toast: undefined }), 4000);
}

const viewer = new PdfViewer(viewerEl, pagesEl, pdfjs as unknown as PdfjsApi, {
  ui: (ui) => store.set({ ui }),
  persist: (state) => {
    const withPath: ViewState = { ...state, pdf: pdfPath };
    vscode.setState(withPath);
    post({ type: 'state', state: withPath });
  },
  firstPaint: ({ reload, version }) => {
    lastTimes.firstPaint = Date.now();
    post({
      type: 'loaded',
      pages: viewer.pageCount,
      version,
      reload,
      times: lastTimes as LoadTimes,
    });
  },
  reloaded: (report) => post({ type: 'reload-report', report }),
  needsData: (message) => reportNeedsData(message),
  error: (message) => post({ type: 'error', message }),
  log: (message) => post({ type: 'log', message }),
});

// ---------------------------------------------------------------- loading

/** The document needs fonts or character maps that Acadus does not ship (decision L18): say so, once. */
function reportNeedsData(detail: string): void {
  if (store.get().needsData) return;
  post({ type: 'log', message: `document needs data that is not bundled: ${detail}` });
  store.set({ needsData: NEEDS_DATA_TEXT });
}

async function openDocument(
  url: string,
  version: number,
  isReload: boolean,
  restore?: ViewState,
): Promise<void> {
  const seq = ++loadSeq;
  const loadStart = Date.now();
  try {
    // The worker script (1.3 MB) and the PDF load in parallel.
    const [, data] = await Promise.all([ensureWorker(resourceBase), fetchBytes(url)]);
    const fetchDone = Date.now();
    const { doc, first } = await openPdf(data, resourceBase, (kind, filename) =>
      reportNeedsData(`${kind}: ${filename}`),
    );
    if (seq !== loadSeq) {
      void doc.loadingTask.destroy();
      return;
    }
    lastTimes = { scriptStart, loadStart, fetchDone, docReady: Date.now() };
    store.set({ status: undefined, compileError: undefined, needsData: undefined });
    viewer.setDocument(doc, first, isReload, version, restore);
  } catch (e) {
    if (seq !== loadSeq) return;
    const message = e instanceof Error ? e.message : String(e);
    if (isReload && viewer.hasDocument) toast(`Could not reload the PDF: ${message}`);
    else store.set({ status: { kind: 'error', text: TEXT.loadFailed(message) } });
    post({ type: 'error', message });
  }
}

// ---------------------------------------------------------------- chrome

const hostCommand = (command: HostCommand): void => post({ type: 'command', command });

const actions: Actions = {
  prevPage: () => viewer.scrollToPage(viewer.currentPage() - 1),
  nextPage: () => viewer.scrollToPage(viewer.currentPage() + 1),
  goToPage: (n) => {
    viewer.scrollToPage(n);
    viewerEl.focus();
  },
  zoomIn: () => viewer.zoomStep(1),
  zoomOut: () => viewer.zoomStep(-1),
  setZoom: (mode) => viewer.setZoom(mode),
  openFind: () => {
    store.set({ findOpen: true });
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.find-input')?.focus());
  },
  closeFind: () => {
    store.set({ findOpen: false });
    viewer.clearFind();
    viewerEl.focus();
  },
  find: (query, matchCase) => viewer.find(query, matchCase),
  findNext: (d) => viewer.findNext(d),
  forwardSync: () => hostCommand('forwardSync'),
  toggleFollow: () => hostCommand('toggleFollow'),
  compile: () => hostCommand('compile'),
  showLog: () => hostCommand('showLog'),
  openExternal: () => hostCommand('openExternal'),
  dismissHint: () => {
    store.set({ hint: undefined });
    post({ type: 'dismissHint' });
  },
};

render(
  <>
    <Toolbar store={store} actions={actions} />
    <FindBar store={store} actions={actions} />
    <Banners store={store} actions={actions} />
  </>,
  document.getElementById('chrome') as HTMLElement,
);
render(
  <Overlay store={store} actions={actions} />,
  document.getElementById('overlay') as HTMLElement,
);

// ---------------------------------------------------------------- keyboard and wheel

// Ctrl or Cmd with the wheel, and pinch: the page sizes change at once and the canvases are re-rendered
// once the gesture pauses, so the stretched pixels are the only cost while it runs.
viewerEl.addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const rect = viewerEl.getBoundingClientRect();
    const at = Math.min(1, Math.max(0, (e.clientY - rect.top) / viewerEl.clientHeight));
    viewer.zoomBy(Math.exp(-e.deltaY * 0.01), at);
  },
  { passive: false },
);

window.addEventListener('keydown', (e) => {
  const mod = isMac ? e.metaKey : e.ctrlKey;
  const typing =
    e.target instanceof HTMLElement &&
    (e.target.tagName === 'VSCODE-TEXTFIELD' || e.target.tagName === 'INPUT');
  if (mod && (e.key === '=' || e.key === '+')) {
    e.preventDefault();
    viewer.zoomStep(1);
  } else if (mod && e.key === '-') {
    e.preventDefault();
    viewer.zoomStep(-1);
  } else if (mod && e.key === '0') {
    e.preventDefault();
    viewer.setZoom('width');
  } else if (mod && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    actions.openFind();
  } else if (e.key === 'F3' || (mod && e.key.toLowerCase() === 'g')) {
    e.preventDefault();
    viewer.findNext(e.shiftKey ? -1 : 1);
  } else if (e.key === 'Escape' && store.get().findOpen) {
    actions.closeFind();
  } else if (!typing && !mod && !e.altKey) {
    scrollKey(e);
  }
  if (mod && !e.altKey) document.body.classList.add('xsync-armed');
});
window.addEventListener('keyup', () => document.body.classList.remove('xsync-armed'));
window.addEventListener('blur', () => document.body.classList.remove('xsync-armed'));

/** Keyboard navigation of the page column: Home, End, PageUp, PageDown, arrows scroll natively; n and p change page. */
function scrollKey(e: KeyboardEvent): void {
  if (e.key === 'Home') {
    e.preventDefault();
    viewer.scrollToPage(1);
  } else if (e.key === 'End') {
    e.preventDefault();
    viewer.scrollToPage(viewer.pageCount);
  } else if (e.key === 'n' || e.key === 'j') viewer.scrollToPage(viewer.currentPage() + 1);
  else if (e.key === 'p' || e.key === 'k') viewer.scrollToPage(viewer.currentPage() - 1);
}

// ---------------------------------------------------------------- inverse sync

function inverseAt(e: MouseEvent): void {
  if (!store.get().canSync) return;
  const page = viewer.pageAt(e.target);
  if (!page) return;
  const rect = page.el.getBoundingClientRect();
  const p = clickToPdfPoint(e.clientX, e.clientY, rect, page.wPt, page.hPt);
  if (!p) return;
  e.preventDefault();
  window.getSelection()?.removeAllRanges();
  const dot = document.createElement('div');
  dot.className = 'sync-dot';
  dot.style.left = `${e.clientX - rect.left}px`;
  dot.style.top = `${e.clientY - rect.top}px`;
  page.el.appendChild(dot);
  dot.addEventListener('animationend', () => dot.remove());
  window.setTimeout(() => dot.remove(), 1000);
  post({ type: 'inverse', page: page.n, x: p.x, y: p.y });
}

// Cmd+click (macOS) or Ctrl+click, and the plugin's double-click.
pagesEl.addEventListener('click', (e) => {
  if (isSyncModifier(e, isMac)) inverseAt(e);
});
pagesEl.addEventListener('dblclick', (e) => inverseAt(e));

// ---------------------------------------------------------------- host messages

window.addEventListener('message', (ev: MessageEvent<HostToWebview>) => {
  const m = ev.data;
  switch (m.type) {
    case 'load': {
      pdfPath = m.pdfPath;
      resourceBase = m.opts.resourceBase;
      viewer.configure({ textLayer: m.opts.textLayer, cacheBytes: m.opts.cacheBytes });
      store.set({
        canCompile: m.opts.canCompile,
        canSync: m.opts.canSync,
        followCaret: m.opts.followCaret,
        stale: m.stale,
        status: undefined,
      });
      void openDocument(
        m.url,
        m.version,
        false,
        chooseRestore(vscode.getState(), m.restore, m.pdfPath),
      );
      break;
    }
    case 'reload':
      void openDocument(m.url, m.version, true);
      break;
    case 'status':
      store.set({
        status:
          m.kind === 'clear'
            ? undefined
            : { kind: m.kind, text: m.text, ...(m.log ? { log: m.log } : {}) },
      });
      break;
    case 'stale':
      store.set({ stale: m.stale, compiling: m.compiling });
      break;
    case 'compileError':
      store.set({ compileError: { summary: m.summary, log: m.log }, compiling: false });
      break;
    case 'forward':
      viewer.forward(m.page, m.x, m.y, m.h, m.w, m.highlight);
      break;
    case 'visibility':
      viewer.setVisible(m.visible);
      break;
    case 'followCaret':
      store.set({ followCaret: m.value });
      break;
    case 'hint':
      store.set({ hint: m.text });
      break;
    case 'command':
      runCommand(m.command);
      break;
  }
});

function runCommand(command: ViewerCommand): void {
  switch (command) {
    case 'find':
      actions.openFind();
      break;
    case 'zoomIn':
      actions.zoomIn();
      break;
    case 'zoomOut':
      actions.zoomOut();
      break;
    case 'fitWidth':
      viewer.setZoom('width');
      break;
    case 'fitPage':
      viewer.setZoom('page');
      break;
    case 'nextPage':
      actions.nextPage();
      break;
    case 'prevPage':
      actions.prevPage();
      break;
  }
}

post({ type: 'ready' });
