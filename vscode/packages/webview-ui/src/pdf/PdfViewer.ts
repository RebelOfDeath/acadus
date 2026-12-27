import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { DEFAULT_CACHE_BYTES, canvasBytes, outputScale, planEviction } from './model/cache';
import { needsExternalData } from './model/errors';
import { findInPage, joinItems, stepMatch, type PageMatch } from './model/find';
import {
  CSS_UNITS,
  PAD,
  anchorAt,
  clamp,
  computeScale,
  layoutPages,
  scrollTopFor,
  stepZoom,
  visibleRange,
  type Anchor,
  type PageSize,
  type Placement,
  type ZoomMode,
} from './model/layout';
import { fitToDocument } from './model/viewState';
import { boxBand, forwardTarget, type ForwardTarget } from './model/syncMath';
import type { ReloadReport, SyncBox, ViewState } from './protocol';

/** The part of pdf.js the viewer uses, so tests can pass a small fake. */
export interface PdfjsApi {
  RenderingCancelledException: new (...args: never[]) => Error;
  TextLayer: new (options: {
    textContentSource: unknown;
    container: HTMLElement;
    viewport: unknown;
  }) => {
    render(): Promise<void>;
    readonly textDivs: HTMLElement[];
    readonly textContentItemsStr: string[];
  };
}

export interface FindState {
  query: string;
  matchCase: boolean;
  /** Matches found so far. */
  count: number;
  /** Zero-based index of the current match, or undefined. */
  current: number | undefined;
  /** The background scan of the pages is still running. */
  searching: boolean;
}

/** What the toolbar shows. */
export interface ViewerUiState {
  pages: number;
  page: number;
  zoomMode: ZoomMode;
  scale: number;
  find: FindState;
}

export interface ViewerEvents {
  /** The visible state changed (page, zoom, document, find). */
  ui(state: ViewerUiState): void;
  /** The view position changed; the host and `setState` keep it. Already debounced. */
  persist(state: ViewState): void;
  /** First pixels of a document are on screen. */
  firstPaint(info: { reload: boolean; version: number }): void;
  /** A reload has been repainted (for tests and measurements). */
  reloaded(report: ReloadReport): void;
  /** A document needs data that Acadus does not ship. Called once per document. */
  needsData(message: string): void;
  error(message: string): void;
  log(message: string): void;
}

interface Slot {
  n: number;
  el: HTMLDivElement;
  size: PageSize;
  place: Placement;
  canvas?: HTMLCanvasElement;
  canvasScale: number;
  canvasDoc: number;
  canvasBytes: number;
  textEl?: HTMLDivElement;
  textDivs?: HTMLElement[];
  task?: RenderTask;
  queued: boolean;
  rendering: boolean;
}

const MAX_CONCURRENT_RENDERS = 2;
/** Documents up to this many pages get a background scan of page sizes; larger ones learn sizes while rendering. */
const SIZE_SCAN_MAX_PAGES = 200;
const STATE_DELAY_MS = 120;

export interface ViewerOptions {
  textLayer: boolean;
  cacheBytes: number;
}

/**
 * The page column: one placeholder per page with its size, pages rendered lazily in a window around the
 * viewport, a canvas byte budget with eviction, zoom that keeps the view anchor, reload that keeps the old
 * pixels on screen until each page is repainted, find over the text items, forward SyncTeX scrolling.
 * pdf.js itself is passed in (see {@link PdfjsApi}); loading bytes and the worker are the caller's job.
 */
export class PdfViewer {
  private doc: PDFDocumentProxy | null = null;
  private docId = 0;
  private slots: Slot[] = [];
  private zoomMode: ZoomMode = 'width';
  private scale = 1;
  private opts: ViewerOptions;
  private visible = true;
  private readonly renderQueue = new Set<Slot>();
  private activeRenders = 0;
  private updateScheduled = false;
  private stateTimer: ReturnType<typeof setTimeout> | undefined;
  private firstPaintDone = true;
  private paintInfo = { reload: false, version: 0 };
  private reloadWatch:
    | { start: number; frames: number; blank: number; top: number; zoom: number; stop: boolean }
    | undefined;
  private needsDataReported = false;
  private lastUiKey = '';
  private resizeObserver: ResizeObserver | undefined;
  private sizeScanSeq = 0;
  private readonly onScroll = (): void => {
    this.scheduleUpdate();
    this.scheduleState();
  };

  // find
  private findState: FindState = {
    query: '',
    matchCase: false,
    count: 0,
    current: undefined,
    searching: false,
  };
  private matches: PageMatch[] = [];
  private pageYs = new Map<number, number[]>();
  /** The text items of each scanned page, to place a highlight inside an item. */
  private pageItems = new Map<number, string[]>();
  private findSeq = 0;

  constructor(
    private readonly viewer: HTMLElement,
    private readonly pagesEl: HTMLElement,
    private readonly pdfjs: PdfjsApi,
    private readonly events: ViewerEvents,
    options: Partial<ViewerOptions> = {},
  ) {
    this.opts = {
      textLayer: options.textLayer ?? true,
      cacheBytes: options.cacheBytes ?? DEFAULT_CACHE_BYTES,
    };
    viewer.addEventListener('scroll', this.onScroll, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        // Deferred a frame: changing layout inside the callback raises "ResizeObserver loop completed with undelivered notifications".
        requestAnimationFrame(() => {
          if (typeof this.zoomMode === 'string' && this.slots.length > 0)
            this.setZoom(this.zoomMode, 0);
          else this.scheduleUpdate();
        });
      });
      this.resizeObserver.observe(viewer);
    }
  }

  configure(options: Partial<ViewerOptions>): void {
    this.opts = { ...this.opts, ...options };
  }

  dispose(): void {
    this.viewer.removeEventListener('scroll', this.onScroll);
    this.resizeObserver?.disconnect();
    clearTimeout(this.stateTimer);
    for (const s of this.slots) this.releaseSlot(s);
    void this.doc?.loadingTask.destroy();
    this.doc = null;
  }

  // ---------------------------------------------------------------- accessors

  get pageCount(): number {
    return this.slots.length;
  }
  get zoom(): ZoomMode {
    return this.zoomMode;
  }
  get currentScale(): number {
    return this.scale;
  }
  get hasDocument(): boolean {
    return this.doc !== null;
  }
  /** Bytes held by page canvases now. */
  get cacheBytesInUse(): number {
    return this.slots.reduce((t, s) => t + s.canvasBytes, 0);
  }
  /** Number of pages that hold a canvas. */
  get canvasCount(): number {
    return this.slots.filter((s) => s.canvas).length;
  }
  /** Scroll position of the pages that exist, for tests. */
  get scrollTop(): number {
    return this.viewer.scrollTop;
  }

  currentPage(): number {
    return this.anchor(0.5).index + 1;
  }

  /** The state to save: page at the top of the viewport, fraction above it, zoom. */
  getViewState(pdf?: string): ViewState {
    const a = this.anchor(0);
    const state: ViewState = {
      zoom: typeof this.zoomMode === 'string' ? this.zoomMode : this.scale,
      page: a.index + 1,
      fraction: a.fraction,
    };
    const top = this.slots[a.index];
    if (top) state.yPt = a.fraction * top.size.hPt;
    if (pdf) state.pdf = pdf;
    return state;
  }

  // ---------------------------------------------------------------- documents

  /**
   * Show a document. A first load restores `restore` (or starts at the top, fit to width). A reload keeps the
   * anchor and zoom; the old canvases stay until each page is repainted.
   */
  setDocument(
    doc: PDFDocumentProxy,
    first: PageSize,
    isReload: boolean,
    version: number,
    restore?: ViewState,
  ): void {
    const anchor = isReload && this.slots.length > 0 ? this.anchor(0) : undefined;
    const savedLeft = this.viewer.scrollLeft;
    const old = this.doc;
    for (const s of this.slots) this.cancelRender(s);
    this.renderQueue.clear();
    this.doc = doc;
    this.docId++;
    this.needsDataReported = false;
    if (isReload) this.startReloadWatch();

    while (this.slots.length > doc.numPages) {
      const s = this.slots.pop();
      if (s) {
        this.releaseSlot(s);
        s.el.remove();
      }
    }
    for (let n = this.slots.length + 1; n <= doc.numPages; n++) {
      const el = document.createElement('div');
      el.className = 'page';
      el.dataset['page'] = String(n);
      this.pagesEl.appendChild(el);
      this.slots.push({
        n,
        el,
        size: { ...first },
        place: { top: 0, height: 0, width: 0 },
        canvasScale: 0,
        canvasDoc: 0,
        canvasBytes: 0,
        queued: false,
        rendering: false,
      });
    }
    for (const s of this.slots) {
      s.size = { ...first };
      s.queued = false;
      s.rendering = false;
    }

    if (!isReload) {
      const r = restore ? fitToDocument(restore, doc.numPages) : undefined;
      this.zoomMode = r?.zoom ?? 'width';
      this.applyLayout();
      if (r)
        this.viewer.scrollTop = scrollTopFor(
          this.placements(),
          { index: r.page - 1, fraction: r.fraction },
          this.viewer.clientHeight,
          0,
        );
      else this.viewer.scrollTop = 0;
    } else {
      this.applyLayout();
      if (anchor)
        this.viewer.scrollTop = scrollTopFor(
          this.placements(),
          anchor,
          this.viewer.clientHeight,
          0,
        );
      this.viewer.scrollLeft = savedLeft;
    }
    if (old) void old.loadingTask.destroy();
    // Pages that are off screen hold the old document's pixels: drop them now.
    const [a, b] = this.window(this.viewer.clientHeight);
    this.slots.forEach((s, i) => {
      if ((i < a || i > b) && s.canvas) this.releaseSlot(s);
    });
    this.firstPaintDone = false;
    this.paintInfo = { reload: isReload, version };
    this.matches = [];
    this.pageYs.clear();
    this.pageItems.clear();
    if (this.findState.query)
      void this.runFind(this.findState.query, this.findState.matchCase, undefined);
    else this.emitUi();
    this.scheduleUpdate();
    const seq = ++this.sizeScanSeq;
    if (doc.numPages > 1 && doc.numPages <= SIZE_SCAN_MAX_PAGES)
      setTimeout(() => void this.scanPageSizes(doc, seq), 80);
  }

  /**
   * Page sizes beyond the first, for small documents. Sequential, so render requests interleave in the
   * worker's queue: on a 608-page book a parallel scan took 30 s and delayed the first page by the same.
   */
  private async scanPageSizes(doc: PDFDocumentProxy, seq: number): Promise<void> {
    let changed = false;
    for (let n = 2; n <= doc.numPages; n++) {
      if (seq !== this.sizeScanSeq || this.doc !== doc) return;
      const p = await doc.getPage(n);
      const v = p.getViewport({ scale: 1 });
      p.cleanup();
      const s = this.slots[n - 1];
      if (s && (Math.abs(v.width - s.size.wPt) > 0.01 || Math.abs(v.height - s.size.hPt) > 0.01)) {
        s.size = { wPt: v.width, hPt: v.height };
        changed = true;
      }
      if (n % 16 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    if (changed && seq === this.sizeScanSeq) this.relayoutKeepingAnchor();
  }

  // ---------------------------------------------------------------- layout and zoom

  private placements(): Placement[] {
    return this.slots.map((s) => s.place);
  }

  private anchor(at: number): Anchor {
    return anchorAt(this.placements(), this.viewer.scrollTop, this.viewer.clientHeight, at);
  }

  private cssScale(): number {
    return this.scale * CSS_UNITS;
  }

  private applyLayout(): void {
    this.scale = computeScale(
      this.zoomMode,
      this.slots.map((s) => s.size),
      this.viewer.clientWidth,
      this.viewer.clientHeight,
      this.anchor(0.5).index,
    );
    const placed = layoutPages(
      this.slots.map((s) => s.size),
      this.cssScale(),
    );
    this.slots.forEach((s, i) => {
      const p = placed[i];
      if (!p) return;
      s.place = p;
      s.el.style.width = `${p.width}px`;
      s.el.style.height = `${p.height}px`;
    });
    this.pagesEl.style.setProperty('--scale-factor', String(this.cssScale()));
  }

  private relayoutKeepingAnchor(): void {
    const a = this.anchor(0);
    this.applyLayout();
    this.viewer.scrollTop = scrollTopFor(this.placements(), a, this.viewer.clientHeight, 0);
    this.scheduleUpdate();
    this.emitUi();
  }

  /** Change the zoom, keeping the document position at `at` (0 top, 0.5 centre) of the viewport. */
  setZoom(mode: ZoomMode, at = 0.5): void {
    if (this.slots.length === 0) {
      this.zoomMode = mode;
      this.emitUi();
      return;
    }
    const a = this.anchor(at);
    this.zoomMode = mode;
    const before = this.scale;
    this.applyLayout();
    this.viewer.scrollTop = scrollTopFor(this.placements(), a, this.viewer.clientHeight, at);
    if (Math.abs(before - this.scale) > 1e-6) {
      // Renders in flight are for the old scale. Their canvases stay on screen until replaced.
      for (const s of this.slots) this.cancelRender(s);
    }
    this.emitUi();
    this.scheduleUpdate();
    this.scheduleState();
  }

  zoomStep(direction: 1 | -1, at = 0.5): void {
    this.setZoom(stepZoom(this.scale, direction), at);
  }

  /** Ctrl/Cmd+wheel and pinch: a continuous factor. */
  zoomBy(factor: number, at: number): void {
    this.setZoom(clamp(this.scale * factor, 0.25, 4), at);
  }

  // ---------------------------------------------------------------- navigation

  scrollToPage(n: number): void {
    const s = this.slots[clamp(n, 1, this.slots.length) - 1];
    if (s) this.viewer.scrollTop = Math.max(0, s.place.top - PAD);
  }

  /** Scroll so a forward SyncTeX result is a third down the pane, and mark it with a fading bands when asked: one per box, so a
   * source line that wraps is marked on each of its lines. Without boxes the band is that of the result itself. */
  forward(
    page: number,
    x: number,
    y: number,
    h: number,
    w: number | undefined,
    highlight: boolean,
    boxes: SyncBox[] = [],
  ): void {
    const s = this.slots[page - 1];
    if (!s) return;
    const t = forwardTarget(
      { x, y, h, ...(w !== undefined ? { w } : {}) },
      { top: s.place.top, height: s.place.height, hPt: s.size.hPt },
      this.cssScale(),
      {
        width: this.viewer.clientWidth,
        height: this.viewer.clientHeight,
        scrollLeft: this.viewer.scrollLeft,
      },
    );
    this.viewer.scrollTop = t.scrollTop;
    if (t.scrollLeft !== undefined) this.viewer.scrollLeft = t.scrollLeft;
    if (!highlight) return;
    this.pagesEl.querySelectorAll('.sync-hl').forEach((n) => n.remove());
    if (boxes.length === 0) this.addBand(s, t.band);
    for (const box of boxes) {
      const slot = this.slots[box.page - 1];
      if (!slot) continue;
      const size = { height: slot.place.height, hPt: slot.size.hPt };
      this.addBand(slot, boxBand(box, size, this.cssScale()));
    }
    this.scheduleUpdate();
  }

  private addBand(s: Slot, at: ForwardTarget['band']): void {
    const band = document.createElement('div');
    band.className = 'sync-hl';
    band.style.top = `${at.top}px`;
    band.style.height = `${at.height}px`;
    if (at.left !== undefined && at.width !== undefined) {
      band.style.left = `${at.left}px`;
      band.style.right = 'auto';
      band.style.width = `${at.width}px`;
    }
    s.el.appendChild(band);
    band.addEventListener('animationend', () => band.remove());
    window.setTimeout(() => band.remove(), 2000);
  }

  /** The page element and size under a client point, for inverse sync. */
  pageAt(
    target: EventTarget | null,
  ): { n: number; el: HTMLElement; wPt: number; hPt: number } | undefined {
    const el = (target as HTMLElement | null)?.closest?.<HTMLElement>('.page');
    if (!el) return undefined;
    const s = this.slots[Number(el.dataset['page']) - 1];
    return s ? { n: s.n, el, wPt: s.size.wPt, hPt: s.size.hPt } : undefined;
  }

  setVisible(v: boolean): void {
    this.visible = v;
    if (v) this.scheduleUpdate();
  }

  // ---------------------------------------------------------------- render pipeline

  private scheduleUpdate(): void {
    if (this.updateScheduled) return;
    this.updateScheduled = true;
    requestAnimationFrame(() => {
      this.updateScheduled = false;
      this.updateVisibility();
    });
  }

  private window(margin: number): [number, number] {
    return visibleRange(this.placements(), this.viewer.scrollTop, this.viewer.clientHeight, margin);
  }

  private needsRender(s: Slot): boolean {
    return !s.canvas || s.canvasDoc !== this.docId || Math.abs(s.canvasScale - this.scale) > 1e-6;
  }

  private updateVisibility(): void {
    if (!this.doc || !this.visible) return;
    const [first, last] = this.window(this.viewer.clientHeight);
    const centre = this.viewer.scrollTop + this.viewer.clientHeight / 2;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s) continue;
      if (i >= first && i <= last) {
        if (this.needsRender(s) && !s.queued && !s.rendering) {
          s.queued = true;
          this.renderQueue.add(s);
        }
      } else {
        if (s.queued) {
          s.queued = false;
          this.renderQueue.delete(s);
        }
        if (s.rendering) this.cancelRender(s);
        // A canvas from an old document is stale; drop it as soon as it is off screen.
        if (s.canvas && s.canvasDoc !== this.docId) this.releaseSlot(s);
      }
    }
    const entries = this.slots.map((s, index) => ({
      index,
      bytes: s.canvasBytes,
      distance: Math.abs(s.place.top + s.place.height / 2 - centre),
    }));
    for (const index of planEviction(entries, first, last, this.opts.cacheBytes)) {
      const s = this.slots[index];
      if (s) this.releaseSlot(s);
    }
    this.pump();
    this.emitUi();
  }

  private pump(): void {
    const centre = this.viewer.scrollTop + this.viewer.clientHeight / 2;
    while (this.activeRenders < MAX_CONCURRENT_RENDERS && this.renderQueue.size > 0) {
      let best: Slot | undefined;
      let bestDist = Infinity;
      for (const s of this.renderQueue) {
        const d = Math.abs(s.place.top + s.place.height / 2 - centre);
        if (d < bestDist) {
          best = s;
          bestDist = d;
        }
      }
      if (!best) return;
      this.renderQueue.delete(best);
      best.queued = false;
      this.activeRenders++;
      void this.renderSlot(best).finally(() => {
        this.activeRenders--;
        this.pump();
      });
    }
  }

  private cancelRender(s: Slot): void {
    s.task?.cancel();
    s.task = undefined;
  }

  private releaseSlot(s: Slot): void {
    this.cancelRender(s);
    if (s.canvas) {
      s.canvas.width = 0;
      s.canvas.height = 0;
      s.canvas.remove();
    }
    s.textEl?.remove();
    s.canvas = undefined;
    s.textEl = undefined;
    s.textDivs = undefined;
    s.canvasBytes = 0;
    s.canvasScale = 0;
  }

  private async renderSlot(s: Slot): Promise<void> {
    const doc = this.doc;
    if (!doc) return;
    const myDoc = this.docId;
    const myScale = this.scale;
    s.rendering = true;
    try {
      const page = await doc.getPage(s.n);
      if (myDoc !== this.docId || Math.abs(myScale - this.scale) > 1e-6) return;
      const unit = page.getViewport({ scale: 1 });
      if (Math.abs(unit.width - s.size.wPt) > 0.01 || Math.abs(unit.height - s.size.hPt) > 0.01) {
        // The placeholder size came from page 1; this page differs. Re-layout, keeping the viewport anchor.
        s.size = { wPt: unit.width, hPt: unit.height };
        this.relayoutKeepingAnchor();
        if (Math.abs(myScale - this.scale) > 1e-6) return;
      }
      const viewport = page.getViewport({ scale: myScale * CSS_UNITS });
      const out = outputScale(viewport.width, viewport.height, window.devicePixelRatio || 1);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width * out));
      canvas.height = Math.max(1, Math.floor(viewport.height * out));
      const task = page.render({
        canvas,
        viewport,
        ...(out !== 1 ? { transform: [out, 0, 0, out, 0, 0] } : {}),
        background: 'rgb(255,255,255)',
      });
      s.task = task;
      try {
        await task.promise;
      } catch (e) {
        if (e instanceof this.pdfjs.RenderingCancelledException) {
          canvas.width = canvas.height = 0;
          return;
        }
        throw e;
      } finally {
        if (s.task === task) s.task = undefined;
      }
      if (myDoc !== this.docId || Math.abs(myScale - this.scale) > 1e-6) {
        canvas.width = canvas.height = 0;
        return;
      }
      // Swap in one step: the old canvas (stale zoom or document) stays visible until now.
      const old = s.canvas;
      if (old) {
        old.replaceWith(canvas);
        old.width = old.height = 0;
      } else {
        s.el.prepend(canvas);
      }
      s.canvas = canvas;
      s.canvasScale = myScale;
      s.canvasDoc = myDoc;
      s.canvasBytes = canvasBytes(canvas.width, canvas.height);
      this.reportFirstPaint();
      if (this.opts.textLayer) await this.renderTextLayer(s, page, viewport, myDoc, myScale);
    } catch (e) {
      this.renderFailed(s, e);
    } finally {
      s.rendering = false;
    }
  }

  private renderFailed(s: Slot, e: unknown): void {
    const message = e instanceof Error ? e.message : String(e);
    if (needsExternalData(e)) {
      if (!this.needsDataReported) {
        this.needsDataReported = true;
        this.events.needsData(message);
      }
      return;
    }
    this.events.error(`render page ${s.n}: ${message}`);
  }

  private async renderTextLayer(
    s: Slot,
    page: PDFPageProxy,
    viewport: unknown,
    myDoc: number,
    myScale: number,
  ): Promise<void> {
    const container = document.createElement('div');
    container.className = 'textLayer';
    const layer = new this.pdfjs.TextLayer({
      textContentSource: page.streamTextContent(),
      container,
      viewport,
    });
    await layer.render();
    if (myDoc !== this.docId || Math.abs(myScale - this.scale) > 1e-6 || s.canvas === undefined)
      return;
    s.textEl?.replaceWith(container);
    if (!s.textEl) s.el.appendChild(container);
    s.textEl = container;
    s.textDivs = layer.textDivs;
    this.applyFindHighlights(s);
  }

  // ---------------------------------------------------------------- reload watch (tests and measurements)

  private startReloadWatch(): void {
    if (this.reloadWatch) this.reloadWatch.stop = true;
    const w = {
      start: performance.now(),
      frames: 0,
      blank: 0,
      top: this.viewer.scrollTop,
      zoom: this.scale,
      stop: false,
    };
    this.reloadWatch = w;
    const tick = (): void => {
      if (w.stop) return;
      w.frames++;
      const [a, b] = this.window(0);
      for (let i = a; i <= b; i++) {
        if (this.slots[i] && !this.slots[i]?.canvas) {
          w.blank++;
          break;
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  private finishReloadWatch(): void {
    const w = this.reloadWatch;
    if (!w) return;
    // Wait until every visible page has been re-rendered for the new document.
    const check = (): void => {
      if (w.stop) return;
      const [a, b] = this.window(0);
      let pending = false;
      for (let i = a; i <= b; i++) {
        const s = this.slots[i];
        if (s && (s.canvasDoc !== this.docId || Math.abs(s.canvasScale - this.scale) > 1e-6))
          pending = true;
      }
      if (pending && performance.now() - w.start < 10_000) {
        setTimeout(check, 30);
        return;
      }
      w.stop = true;
      this.events.reloaded({
        blankFrames: w.blank,
        frames: w.frames,
        scrollTopBefore: w.top,
        scrollTopAfter: this.viewer.scrollTop,
        zoomBefore: w.zoom,
        zoomAfter: this.scale,
        durationMs: Math.round(performance.now() - w.start),
      });
    };
    check();
  }

  private reportFirstPaint(): void {
    if (this.firstPaintDone) return;
    this.firstPaintDone = true;
    if (this.paintInfo.reload) this.finishReloadWatch();
    this.events.firstPaint(this.paintInfo);
  }

  // ---------------------------------------------------------------- state

  private scheduleState(): void {
    clearTimeout(this.stateTimer);
    this.stateTimer = setTimeout(() => {
      if (this.slots.length === 0) return;
      this.events.persist(this.getViewState());
    }, STATE_DELAY_MS);
  }

  private emitUi(): void {
    if (this.slots.length === 0 && !this.doc) {
      // Nothing loaded: still tell the UI so the page box shows 0.
    }
    const ui: ViewerUiState = {
      pages: this.slots.length,
      page: this.slots.length > 0 ? this.currentPage() : 0,
      zoomMode: this.zoomMode,
      scale: this.scale,
      find: this.findState,
    };
    const key = JSON.stringify([
      ui.pages,
      ui.page,
      ui.zoomMode,
      Math.round(ui.scale * 1000),
      ui.find,
    ]);
    if (key === this.lastUiKey) return;
    this.lastUiKey = key;
    this.events.ui(ui);
  }

  // ---------------------------------------------------------------- find

  /** Start a search. The pages are scanned one after another in the background; matches count up as they come. */
  find(query: string, matchCase: boolean): void {
    void this.runFind(query, matchCase, undefined);
  }

  findNext(direction: 1 | -1): void {
    const next = stepMatch(this.matches.length, this.findState.current, direction);
    if (next === undefined) return;
    this.findState = { ...this.findState, current: next };
    this.showCurrentMatch();
    this.refreshHighlights();
    this.emitUi();
  }

  clearFind(): void {
    this.findSeq++;
    this.matches = [];
    this.findState = {
      query: '',
      matchCase: this.findState.matchCase,
      count: 0,
      current: undefined,
      searching: false,
    };
    this.refreshHighlights();
    this.emitUi();
  }

  private async runFind(
    query: string,
    matchCase: boolean,
    keepCurrent: number | undefined,
  ): Promise<void> {
    const seq = ++this.findSeq;
    const doc = this.doc;
    this.matches = [];
    this.findState = {
      query,
      matchCase,
      count: 0,
      current: keepCurrent,
      searching: query.trim().length > 0,
    };
    this.refreshHighlights();
    this.emitUi();
    if (!doc || query.trim().length === 0) return;
    let first = true;
    for (let n = 1; n <= doc.numPages; n++) {
      if (seq !== this.findSeq || this.doc !== doc) return;
      let items: string[];
      try {
        const page = await doc.getPage(n);
        const content = await page.getTextContent();
        items = [];
        const yList: number[] = [];
        for (const it of content.items) {
          if ('str' in it) {
            items.push(it.str);
            yList.push((it.transform as number[])[5] ?? 0);
          }
        }
        this.pageYs.set(n, yList);
        this.pageItems.set(n, items);
        page.cleanup();
      } catch (e) {
        this.events.log(`find: page ${n}: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
      if (seq !== this.findSeq) return;
      const found = findInPage(n, items, query, matchCase);
      if (found.length > 0) {
        this.matches.push(...found);
        this.findState = { ...this.findState, count: this.matches.length };
        if (first) {
          first = false;
          this.findState = { ...this.findState, current: 0 };
          this.showCurrentMatch();
        }
        const slot = this.slots[n - 1];
        if (slot) this.applyFindHighlights(slot);
        this.emitUi();
      }
      if (n % 8 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    if (seq === this.findSeq) {
      this.findState = { ...this.findState, searching: false };
      this.emitUi();
    }
  }

  private showCurrentMatch(): void {
    const idx = this.findState.current;
    const m = idx === undefined ? undefined : this.matches[idx];
    if (!m) return;
    const s = this.slots[m.page - 1];
    if (!s) return;
    const y = this.pageYs.get(m.page)?.[m.itemStart];
    if (y !== undefined) {
      const yCss = (1 - y / s.size.hPt) * s.place.height;
      this.viewer.scrollTop = Math.max(0, s.place.top + yCss - this.viewer.clientHeight / 3);
    } else {
      this.scrollToPage(m.page);
    }
    this.scheduleUpdate();
  }

  private refreshHighlights(): void {
    if (highlightApi()) {
      this.paintHighlights();
      return;
    }
    for (const s of this.slots) this.applyFindHighlights(s);
  }

  /**
   * With the CSS Custom Highlight API the match is marked inside its text item, so a word is highlighted and not the
   * whole line. Without it (the test DOM) the text items that hold the match get a class.
   */
  private paintHighlights(): void {
    const all: Range[] = [];
    const current: Range[] = [];
    if (this.findState.query !== '') {
      this.matches.forEach((m, i) => {
        const slot = this.slots[m.page - 1];
        const items = this.pageItems.get(m.page);
        if (!slot?.textDivs || !items) return;
        const { starts } = joinItems(items);
        for (let k = m.itemStart; k <= m.itemEnd; k++) {
          const node = slot.textDivs[k]?.firstChild;
          if (!node || node.nodeType !== Node.TEXT_NODE) continue;
          const length = items[k]?.length ?? 0;
          const from = k === m.itemStart ? Math.max(0, m.start - (starts[k] ?? 0)) : 0;
          const to = k === m.itemEnd ? Math.min(length, m.end - (starts[k] ?? 0)) : length;
          if (to <= from) continue;
          const range = new Range();
          range.setStart(node, from);
          range.setEnd(node, to);
          all.push(range);
          if (i === this.findState.current) current.push(range);
        }
      });
    }
    const registry = CSS.highlights;
    if (all.length === 0) registry.delete('pdf-find');
    else registry.set('pdf-find', new Highlight(...all));
    if (current.length === 0) registry.delete('pdf-find-current');
    else registry.set('pdf-find-current', new Highlight(...current));
  }

  private applyFindHighlights(s: Slot): void {
    if (highlightApi()) {
      this.paintHighlights();
      return;
    }
    if (!s.textDivs) return;
    for (const d of s.textDivs) d.classList.remove('find-hit', 'find-current');
    if (this.findState.query === '') return;
    this.matches.forEach((m, i) => {
      if (m.page !== s.n) return;
      for (let k = m.itemStart; k <= m.itemEnd; k++) {
        const d = s.textDivs?.[k];
        if (d) d.classList.add('find-hit');
        if (d && i === this.findState.current) d.classList.add('find-current');
      }
    });
  }
}

/** Whether the browser has the CSS Custom Highlight API. */
function highlightApi(): boolean {
  return typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';
}
