import * as pdfjs from 'pdfjs-dist';
import type { ProtocolClient, WithCommon } from '../protocol';
import { ensureWorker, fetchBytes, openPdf } from './loader';
import { NEEDS_DATA_TEXT } from './model/errors';
import { clickToPdfPoint, isSyncModifier } from './model/syncMath';
import { chooseRestore } from './model/viewState';
import { PdfViewer, type PdfjsApi } from './PdfViewer';
import type { LoadTimes, PdfProtocol, ViewState, ViewerCommand } from './protocol';
import type { Actions } from './ui/Chrome';
import { TEXT } from './ui/texts';
import type { AppState, Store } from './ui/store';

export interface ControllerOptions {
  client: ProtocolClient<WithCommon<PdfProtocol>>;
  store: Store<AppState>;
  /** The view the webview saved before it was destroyed. */
  saved: ViewState | undefined;
  save(state: ViewState): void;
}

const isMac = /Mac|iPhone|iPad/.test(navigator.platform) || /Mac OS X/.test(navigator.userAgent);

/**
 * Connects the host's events to the page column and the chrome, and the user's gestures (zoom keys, wheel, click,
 * double-click) to the host. The chrome only reads the store; the page column is `PdfViewer`.
 */
export class PdfController {
  readonly viewerElement: HTMLDivElement;
  readonly viewer: PdfViewer;
  private readonly pages: HTMLDivElement;
  private readonly cleanups: (() => void)[] = [];
  private pdfPath = '';
  private resourceBase = '';
  private loadSeq = 0;
  private lastTimes: Partial<LoadTimes> = {};
  private toastTimer: number | undefined;
  private readonly scriptStart = Date.now();

  constructor(private readonly o: ControllerOptions) {
    this.viewerElement = document.createElement('div');
    this.viewerElement.id = 'viewer';
    this.viewerElement.tabIndex = 0;
    this.viewerElement.setAttribute('role', 'document');
    this.viewerElement.setAttribute('aria-label', 'PDF pages');
    this.pages = document.createElement('div');
    this.pages.id = 'pages';
    this.viewerElement.appendChild(this.pages);
    this.viewer = new PdfViewer(this.viewerElement, this.pages, pdfjs as unknown as PdfjsApi, {
      ui: (ui) => o.store.set({ ui }),
      persist: (state) => {
        const withPath: ViewState = { ...state, pdf: this.pdfPath };
        o.save(withPath);
        o.client.notify('viewState', { state: withPath });
      },
      firstPaint: ({ reload, version }) => {
        this.lastTimes.firstPaint = Date.now();
        o.client.notify('loaded', {
          pages: this.viewer.pageCount,
          version,
          reload,
          times: this.lastTimes as LoadTimes,
        });
      },
      reloaded: (report) => o.client.notify('reloadReport', { report }),
      needsData: (message) => this.reportNeedsData(message),
      error: (message) => o.client.notify('error', { message }),
      log: (message) => o.client.notify('log', { message }),
    });
    this.subscribeToHost();
  }

  /**
   * Listen to the host. This runs in the constructor, which runs while the page renders: the kit sends `ready` right
   * after that render, and the host answers at once, so a listener added in an effect could miss the document.
   */
  private subscribeToHost(): void {
    const { client } = this.o;
    const on = <K extends Parameters<typeof client.on>[0]>(
      name: K,
      listener: Parameters<typeof client.on<K>>[1],
    ): void => {
      this.cleanups.push(client.on(name, listener));
    };
    on('load', (m) => {
      this.pdfPath = m.pdfPath;
      this.resourceBase = m.opts.resourceBase;
      this.viewer.configure({ textLayer: m.opts.textLayer, cacheBytes: m.opts.cacheBytes });
      this.o.store.set({
        canCompile: m.opts.canCompile,
        canSync: m.opts.canSync,
        followCaret: m.opts.followCaret,
        stale: m.stale,
        status: undefined,
      });
      void this.openDocument(
        m.url,
        m.version,
        false,
        chooseRestore(this.o.saved, m.restore, m.pdfPath),
      );
    });
    on('reload', (m) => void this.openDocument(m.url, m.version, true));
    on('status', (m) =>
      this.o.store.set({
        status:
          m.kind === 'clear'
            ? undefined
            : { kind: m.kind, text: m.text, ...(m.log ? { log: m.log } : {}) },
        // A successful compile ends the error card, also when it left the PDF as it was and nothing reloads.
        ...(m.kind === 'clear' ? { compileError: undefined } : {}),
      }),
    );
    on('stale', (m) => this.o.store.set({ stale: m.stale, compiling: m.compiling }));
    on('compileError', (m) =>
      this.o.store.set({ compileError: { summary: m.summary, log: m.log }, compiling: false }),
    );
    on('forward', (m) => this.viewer.forward(m.page, m.x, m.y, m.h, m.w, m.highlight, m.boxes));
    on('visibility', (m) => this.viewer.setVisible(m.visible));
    on('followCaret', (m) => this.o.store.set({ followCaret: m.value }));
    on('hint', (m) => this.o.store.set({ hint: m.text }));
    on('viewerCommand', (m) => this.runCommand(m.command));
    on('focus', () => this.viewerElement.focus());
  }

  /** Install the input handlers. */
  start(): void {
    const { client } = this.o;

    // CSP violations and errors go to the host log; the webview console is hard to reach.
    this.listen<SecurityPolicyViolationEvent>(document, 'securitypolicyviolation', (e) =>
      client.notify('log', {
        message: `CSP violation: ${e.violatedDirective} blocked ${e.blockedURI}`,
      }),
    );

    // Ctrl or Cmd with the wheel, and pinch: the page sizes change at once and the canvases are re-rendered once
    // the gesture pauses, so the stretched pixels are the only cost while it runs.
    this.listen<WheelEvent>(
      this.viewerElement,
      'wheel',
      (e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        const rect = this.viewerElement.getBoundingClientRect();
        const at = Math.min(
          1,
          Math.max(0, (e.clientY - rect.top) / this.viewerElement.clientHeight),
        );
        this.viewer.zoomBy(Math.exp(-e.deltaY * 0.01), at);
      },
      { passive: false },
    );
    this.listen<KeyboardEvent>(window, 'keydown', (e) => this.onKeyDown(e));
    this.listen(window, 'keyup', () => document.body.classList.remove('xsync-armed'));
    this.listen(window, 'blur', () => document.body.classList.remove('xsync-armed'));
    // Cmd+click (macOS) or Ctrl+click, and the plugin's double-click.
    this.listen<MouseEvent>(this.pages, 'click', (e) => {
      if (isSyncModifier(e, isMac)) this.inverseAt(e);
    });
    this.listen<MouseEvent>(this.pages, 'dblclick', (e) => this.inverseAt(e));
  }

  dispose(): void {
    for (const c of this.cleanups.splice(0)) c();
    window.clearTimeout(this.toastTimer);
    this.viewer.dispose();
  }

  private listen<E extends Event>(
    target: EventTarget,
    name: string,
    handler: (e: E) => void,
    options?: AddEventListenerOptions,
  ): void {
    const fn = handler as unknown as EventListener;
    target.addEventListener(name, fn, options);
    this.cleanups.push(() => target.removeEventListener(name, fn, options));
  }

  // ---------------------------------------------------------------- loading

  private async openDocument(
    url: string,
    version: number,
    isReload: boolean,
    restore?: ViewState,
  ): Promise<void> {
    const seq = ++this.loadSeq;
    const loadStart = Date.now();
    try {
      // The worker script (1.3 MB) and the PDF load in parallel.
      const [, data] = await Promise.all([ensureWorker(this.resourceBase), fetchBytes(url)]);
      const fetchDone = Date.now();
      const { doc, first } = await openPdf(data, this.resourceBase, (kind, filename) =>
        this.reportNeedsData(`${kind}: ${filename}`),
      );
      if (seq !== this.loadSeq) {
        void doc.loadingTask.destroy();
        return;
      }
      this.lastTimes = {
        scriptStart: this.scriptStart,
        loadStart,
        fetchDone,
        docReady: Date.now(),
      };
      this.o.store.set({ status: undefined, compileError: undefined, needsData: undefined });
      this.viewer.setDocument(doc, first, isReload, version, restore);
    } catch (e) {
      if (seq !== this.loadSeq) return;
      const message = e instanceof Error ? e.message : String(e);
      if (isReload && this.viewer.hasDocument) this.toast(`Could not reload the PDF: ${message}`);
      else this.o.store.set({ status: { kind: 'error', text: TEXT.loadFailed(message) } });
      this.o.client.notify('error', { message });
    }
  }

  /** The document needs fonts or character maps that Acadus does not ship (decision L18): say so, once. */
  private reportNeedsData(detail: string): void {
    if (this.o.store.get().needsData) return;
    this.o.client.notify('log', { message: `document needs data that is not bundled: ${detail}` });
    this.o.store.set({ needsData: NEEDS_DATA_TEXT });
  }

  private toast(text: string): void {
    this.o.store.set({ toast: text });
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.o.store.set({ toast: undefined }), 4000);
  }

  // ---------------------------------------------------------------- input

  private onKeyDown(e: KeyboardEvent): void {
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const target = e.target instanceof HTMLElement ? e.target : undefined;
    const typing =
      target !== undefined && (target.tagName === 'VSCODE-TEXTFIELD' || target.tagName === 'INPUT');
    if (mod && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      this.viewer.zoomStep(1);
    } else if (mod && e.key === '-') {
      e.preventDefault();
      this.viewer.zoomStep(-1);
    } else if (mod && e.key === '0') {
      e.preventDefault();
      this.viewer.setZoom('width');
    } else if (mod && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      this.actions.openFind();
    } else if (e.key === 'F3' || (mod && e.key.toLowerCase() === 'g')) {
      e.preventDefault();
      this.viewer.findNext(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape' && this.o.store.get().findOpen) {
      this.actions.closeFind();
    } else if (!typing && !mod && !e.altKey) {
      this.pageKey(e);
    }
    if (mod && !e.altKey) document.body.classList.add('xsync-armed');
  }

  /** Keyboard navigation of the page column: Home, End, and n, p, j, k for the next and previous page; the arrow and Page keys scroll natively. */
  private pageKey(e: KeyboardEvent): void {
    if (e.key === 'Home') {
      e.preventDefault();
      this.viewer.scrollToPage(1);
    } else if (e.key === 'End') {
      e.preventDefault();
      this.viewer.scrollToPage(this.viewer.pageCount);
    } else if (e.key === 'n' || e.key === 'j')
      this.viewer.scrollToPage(this.viewer.currentPage() + 1);
    else if (e.key === 'p' || e.key === 'k')
      this.viewer.scrollToPage(this.viewer.currentPage() - 1);
  }

  private inverseAt(e: MouseEvent): void {
    if (!this.o.store.get().canSync) return;
    const page = this.viewer.pageAt(e.target);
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
    void this.o.client
      .request('inverse', { page: page.n, x: p.x, y: p.y })
      .catch((error: unknown) =>
        this.o.client.notify('error', {
          message: error instanceof Error ? error.message : String(error),
        }),
      );
  }

  private runCommand(command: ViewerCommand): void {
    switch (command) {
      case 'find':
        this.actions.openFind();
        break;
      case 'zoomIn':
        this.actions.zoomIn();
        break;
      case 'zoomOut':
        this.actions.zoomOut();
        break;
      case 'fitWidth':
        this.viewer.setZoom('width');
        break;
      case 'fitPage':
        this.viewer.setZoom('page');
        break;
      case 'nextPage':
        this.actions.nextPage();
        break;
      case 'prevPage':
        this.actions.prevPage();
        break;
    }
  }

  // ---------------------------------------------------------------- what the chrome can ask for

  private hostCommand(id: string, ...args: unknown[]): void {
    void this.o.client.request('command', { id, args }).catch((error: unknown) =>
      this.o.client.notify('error', {
        message: error instanceof Error ? error.message : String(error),
      }),
    );
  }

  readonly actions: Actions = {
    prevPage: () => this.viewer.scrollToPage(this.viewer.currentPage() - 1),
    nextPage: () => this.viewer.scrollToPage(this.viewer.currentPage() + 1),
    goToPage: (n) => {
      this.viewer.scrollToPage(n);
      this.viewerElement.focus();
    },
    zoomIn: () => this.viewer.zoomStep(1),
    zoomOut: () => this.viewer.zoomStep(-1),
    setZoom: (mode) => this.viewer.setZoom(mode),
    openFind: () => {
      this.o.store.set({ findOpen: true });
      requestAnimationFrame(() => document.getElementById('pdf-find-input')?.focus());
    },
    closeFind: () => {
      this.o.store.set({ findOpen: false });
      this.viewer.clearFind();
      this.viewerElement.focus();
    },
    find: (query, matchCase) => this.viewer.find(query, matchCase),
    findNext: (d) => this.viewer.findNext(d),
    forwardSync: () => this.hostCommand('acadus.syncTexForward'),
    toggleFollow: () => this.hostCommand('acadus.pdf.toggleFollowCaret'),
    compile: () => this.hostCommand('acadus.compile', this.pdfPath),
    showLog: () => this.hostCommand('acadus.pdf.showCompileLog', this.pdfPath),
    openExternal: () => this.o.client.notify('openExternal'),
    dismissHint: () => {
      this.o.store.set({ hint: undefined });
      this.o.client.notify('dismissHint');
    },
  };
}
