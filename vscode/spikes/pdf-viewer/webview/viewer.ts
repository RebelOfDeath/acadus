import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import type { BenchOptions, HostToWebview, LoadTimes, ReloadReport, ViewState, ViewerOptions, WebviewToHost } from '../src/protocol';

declare function acquireVsCodeApi(): {
  postMessage(message: WebviewToHost): void;
  getState(): ViewState | undefined;
  setState(state: ViewState): void;
};

const scriptStart = Date.now();
const vscode = acquireVsCodeApi();
const post = (m: WebviewToHost): void => vscode.postMessage(m);

// Surface CSP violations and errors in the host log; the webview console is otherwise hard to reach in automation.
document.addEventListener('securitypolicyviolation', (e) => post({ type: 'log', message: `CSP violation: ${e.violatedDirective} blocked ${e.blockedURI}` }));
window.addEventListener('error', (e) => post({ type: 'error', message: `window error: ${e.message}` }));
window.addEventListener('unhandledrejection', (e) => post({ type: 'error', message: `unhandled rejection: ${String((e.reason as Error | undefined)?.message ?? e.reason)}` }));

/** pdf.js scale 1 is 72 dpi; 96/72 makes 100% the size Acrobat and browsers show. */
const CSS_UNITS = 96 / 72;
const PAD = 8;
const GAP = 8;
/** Largest canvas, in device pixels, before the output scale is reduced (pdf.js uses 2^25). */
const MAX_CANVAS_PIXELS = 16_777_216;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
const MAX_CONCURRENT_RENDERS = 2;

interface Slot {
  n: number;
  el: HTMLDivElement;
  wPt: number;
  hPt: number;
  top: number;
  height: number;
  canvas?: HTMLCanvasElement;
  canvasScale: number;
  canvasDoc: number;
  canvasBytes: number;
  textEl?: HTMLDivElement;
  task?: RenderTask;
  queued: boolean;
  rendering: boolean;
  lastUse: number;
}

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

const viewer = $<HTMLDivElement>('viewer');
const pagesEl = $<HTMLDivElement>('pages');
const pageInput = $<HTMLInputElement>('pageInput');
const pageCount = $<HTMLSpanElement>('pageCount');
const zoomSelect = $<HTMLSelectElement>('zoomSelect');
const statusEl = $<HTMLDivElement>('status');
const toastEl = $<HTMLDivElement>('toast');
const followBtn = $<HTMLButtonElement>('followBtn');

let opts: ViewerOptions | undefined;
let pdfPath = '';
let pdfDoc: PDFDocumentProxy | null = null;
let docId = 0;
let loadSeq = 0;
let slots: Slot[] = [];
let zoomMode: 'width' | 'page' | number = 'width';
let scale = 1;
let visible = true;
let trimTimer: number | undefined;
let followCursor = false;
let firstPaintReported = false;
let pendingSizeScan: (() => void) | undefined;
let currentTimes: Partial<LoadTimes> = {};
const renderQueue = new Set<Slot>();
let activeRenders = 0;
let updateScheduled = false;
const renderStats: { n: number; ms: number }[] = [];
let workerBlobUrl: string | undefined;

const isMac = /Mac|iPhone|iPad/.test(navigator.platform) || /Mac OS X/.test(navigator.userAgent);

// ---------------------------------------------------------------- layout

function cssScale(): number {
  return scale * CSS_UNITS;
}

function layout(): void {
  const cs = cssScale();
  let y = PAD;
  for (const s of slots) {
    const w = s.wPt * cs;
    const h = s.hPt * cs;
    s.el.style.width = `${w}px`;
    s.el.style.height = `${h}px`;
    s.top = y;
    s.height = h;
    y += h + GAP;
  }
  pagesEl.style.setProperty('--scale-factor', String(cs));
}

function findSlotAt(y: number): number {
  // Binary search for the last slot whose top is <= y (document coordinates).
  let lo = 0;
  let hi = slots.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = slots[mid];
    if (s && s.top <= y) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

function visibleRange(margin: number): [number, number] {
  if (slots.length === 0) return [0, -1];
  const from = viewer.scrollTop - margin;
  const to = viewer.scrollTop + viewer.clientHeight + margin;
  let first = findSlotAt(from);
  const f = slots[first];
  if (f && f.top + f.height < from) first = Math.min(first + 1, slots.length - 1);
  const last = findSlotAt(to);
  return [first, last];
}

interface Anchor {
  index: number;
  fraction: number;
}

/** The document position at a given offset from the top of the viewport (0 = top edge, 0.5 = centre). */
function getAnchor(at: number): Anchor {
  const y = viewer.scrollTop + viewer.clientHeight * at;
  const i = findSlotAt(y);
  const s = slots[i];
  if (!s) return { index: 0, fraction: 0 };
  return { index: i, fraction: s.height > 0 ? (y - s.top) / s.height : 0 };
}

function restoreAnchor(a: Anchor, at: number): void {
  const s = slots[Math.min(a.index, slots.length - 1)];
  if (!s) return;
  viewer.scrollTop = s.top + a.fraction * s.height - viewer.clientHeight * at;
}

function computeScale(mode: 'width' | 'page' | number): number {
  if (typeof mode === 'number') return clamp(mode, MIN_ZOOM, MAX_ZOOM);
  if (slots.length === 0) return 1;
  const maxW = Math.max(...slots.map((s) => s.wPt));
  const availW = viewer.clientWidth - 2 * PAD;
  const fitW = availW / (maxW * CSS_UNITS);
  if (mode === 'width') return clamp(fitW, MIN_ZOOM, MAX_ZOOM);
  const cur = slots[getAnchor(0.5).index];
  const hPt = cur ? cur.hPt : Math.max(...slots.map((s) => s.hPt));
  const fitH = (viewer.clientHeight - 2 * PAD) / (hPt * CSS_UNITS);
  return clamp(Math.min(fitW, fitH), MIN_ZOOM, MAX_ZOOM);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function setZoom(mode: 'width' | 'page' | number, at = 0.5): void {
  const anchor = getAnchor(at);
  zoomMode = mode;
  const next = computeScale(mode);
  if (Math.abs(next - scale) > 1e-6 || slots.some((s) => !s.el.style.width)) {
    scale = next;
    layout();
    restoreAnchor(anchor, at);
    // Renders in flight are for the old scale. Their canvases stay on screen until replaced.
    for (const s of slots) cancelRender(s);
  }
  syncZoomUi();
  scheduleUpdate();
  saveState();
}

function syncZoomUi(): void {
  const custom = zoomSelect.querySelector<HTMLOptionElement>('option[data-custom]');
  if (typeof zoomMode === 'string') {
    zoomSelect.value = zoomMode;
    custom?.remove();
  } else {
    const pct = String(Math.round(scale * 100));
    const preset = Array.from(zoomSelect.options).find((o) => o.value === pct && !o.dataset.custom);
    if (preset) {
      zoomSelect.value = preset.value;
      custom?.remove();
    } else {
      const opt = custom ?? Object.assign(document.createElement('option'), { value: pct });
      opt.dataset.custom = '1';
      opt.value = pct;
      opt.textContent = `${pct}%`;
      if (!custom) zoomSelect.appendChild(opt);
      zoomSelect.value = pct;
    }
  }
}

// ---------------------------------------------------------------- render pipeline

function scheduleUpdate(): void {
  if (updateScheduled) return;
  updateScheduled = true;
  requestAnimationFrame(() => {
    updateScheduled = false;
    updateVisibility();
  });
}

function needsRender(s: Slot): boolean {
  return !s.canvas || s.canvasDoc !== docId || Math.abs(s.canvasScale - scale) > 1e-6;
}

function updateVisibility(): void {
  if (!pdfDoc || !visible) return;
  const margin = viewer.clientHeight;
  const [first, last] = visibleRange(margin);
  const now = performance.now();
  const centre = viewer.scrollTop + viewer.clientHeight / 2;
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    if (!s) continue;
    const inRange = i >= first && i <= last;
    if (inRange) {
      s.lastUse = now;
      if (needsRender(s) && !s.queued && !s.rendering) {
        s.queued = true;
        renderQueue.add(s);
      }
    } else {
      if (s.queued) {
        s.queued = false;
        renderQueue.delete(s);
      }
      if (s.rendering) cancelRender(s);
      // A canvas from an old document is stale; drop it as soon as it is off screen.
      if (s.canvas && s.canvasDoc !== docId) releaseSlot(s);
    }
  }
  evict(first, last, centre);
  pump();
  updatePageIndicator();
}

function evict(first: number, last: number, centre: number): void {
  const budget = opts?.cacheBytes ?? 192 * 1024 * 1024;
  let total = 0;
  for (const s of slots) total += s.canvasBytes;
  if (total <= budget) return;
  const candidates = slots
    .map((s, i) => ({ s, i }))
    .filter(({ s, i }) => s.canvas && (i < first || i > last))
    .sort((a, b) => Math.abs(b.s.top + b.s.height / 2 - centre) - Math.abs(a.s.top + a.s.height / 2 - centre));
  for (const { s } of candidates) {
    if (total <= budget) break;
    total -= s.canvasBytes;
    releaseSlot(s);
  }
}

function pump(): void {
  const centre = viewer.scrollTop + viewer.clientHeight / 2;
  while (activeRenders < MAX_CONCURRENT_RENDERS && renderQueue.size > 0) {
    let best: Slot | undefined;
    let bestDist = Infinity;
    for (const s of renderQueue) {
      const d = Math.abs(s.top + s.height / 2 - centre);
      if (d < bestDist) {
        best = s;
        bestDist = d;
      }
    }
    if (!best) return;
    renderQueue.delete(best);
    best.queued = false;
    activeRenders++;
    void renderSlot(best).finally(() => {
      activeRenders--;
      pump();
    });
  }
}

function cancelRender(s: Slot): void {
  s.task?.cancel();
  s.task = undefined;
}

function releaseSlot(s: Slot): void {
  cancelRender(s);
  if (s.canvas) {
    s.canvas.width = 0;
    s.canvas.height = 0;
    s.canvas.remove();
  }
  s.textEl?.remove();
  s.canvas = undefined;
  s.textEl = undefined;
  s.canvasBytes = 0;
  s.canvasScale = 0;
}

async function renderSlot(s: Slot): Promise<void> {
  const doc = pdfDoc;
  if (!doc) return;
  const myDoc = docId;
  const myScale = scale;
  const t0 = performance.now();
  s.rendering = true;
  try {
    const page = await doc.getPage(s.n);
    const tPage = performance.now() - t0;
    if (myDoc !== docId || Math.abs(myScale - scale) > 1e-6) return;
    const unit = page.getViewport({ scale: 1 });
    if (Math.abs(unit.width - s.wPt) > 0.01 || Math.abs(unit.height - s.hPt) > 0.01) {
      // The placeholder size came from page 1; this page differs. Re-layout, keeping the viewport anchor.
      const anchor = getAnchor(0);
      s.wPt = unit.width;
      s.hPt = unit.height;
      layout();
      restoreAnchor(anchor, 0);
    }
    const viewport = page.getViewport({ scale: myScale * CSS_UNITS });
    const dpr = window.devicePixelRatio || 1;
    let out = dpr;
    if (viewport.width * viewport.height * dpr * dpr > MAX_CANVAS_PIXELS) {
      out = Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height));
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width * out));
    canvas.height = Math.max(1, Math.floor(viewport.height * out));
    const task = page.render({
      canvas,
      viewport,
      transform: out !== 1 ? [out, 0, 0, out, 0, 0] : undefined,
      background: 'rgb(255,255,255)',
    });
    s.task = task;
    try {
      await task.promise;
    } catch (e) {
      if (e instanceof pdfjs.RenderingCancelledException) {
        canvas.width = canvas.height = 0;
        return;
      }
      throw e;
    } finally {
      if (s.task === task) s.task = undefined;
    }
    if (myDoc !== docId || Math.abs(myScale - scale) > 1e-6) {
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
    s.canvasBytes = canvas.width * canvas.height * 4;
    renderStats.push({ n: s.n, ms: performance.now() - t0 });
    if (renderStats.length <= 3 && !firstPaintReported) post({ type: 'log', message: `first render page ${s.n}: getPage ${tPage.toFixed(0)} ms, total ${(performance.now() - t0).toFixed(0)} ms` });
    reportFirstPaint();
    if (opts?.textLayer) await renderTextLayer(s, page, viewport, myDoc, myScale);
  } catch (e) {
    post({ type: 'error', message: `render page ${s.n}: ${(e as Error).message}` });
  } finally {
    s.rendering = false;
  }
}

async function renderTextLayer(
  s: Slot,
  page: Awaited<ReturnType<PDFDocumentProxy['getPage']>>,
  viewport: ReturnType<typeof page.getViewport>,
  myDoc: number,
  myScale: number,
): Promise<void> {
  const container = document.createElement('div');
  container.className = 'textLayer';
  const layer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container, viewport });
  await layer.render();
  if (myDoc !== docId || Math.abs(myScale - scale) > 1e-6 || s.canvas === undefined) return;
  s.textEl?.replaceWith(container);
  if (!s.textEl) s.el.appendChild(container);
  s.textEl = container;
}

interface ReloadWatch {
  start: number;
  frames: number;
  blank: number;
  top: number;
  zoom: number;
  stop: boolean;
}
let reloadWatch: ReloadWatch | undefined;

/** Counts frames in which a visible page is blank between a reload starting and the pages being repainted. */
function startReloadWatch(): void {
  if (reloadWatch) reloadWatch.stop = true;
  const w: ReloadWatch = { start: performance.now(), frames: 0, blank: 0, top: viewer.scrollTop, zoom: scale, stop: false };
  reloadWatch = w;
  const tick = (): void => {
    if (w.stop) return;
    w.frames++;
    const [a, b] = visibleRange(0);
    for (let i = a; i <= b; i++) {
      if (slots[i] && !slots[i]?.canvas) {
        w.blank++;
        break;
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function finishReloadWatch(): void {
  const w = reloadWatch;
  if (!w) return;
  // Wait until every visible page has been re-rendered for the new document.
  const check = (): void => {
    if (w.stop) return;
    const [a, b] = visibleRange(0);
    let pending = false;
    for (let i = a; i <= b; i++) {
      const s = slots[i];
      if (s && (s.canvasDoc !== docId || Math.abs(s.canvasScale - scale) > 1e-6)) pending = true;
    }
    if (pending && performance.now() - w.start < 10_000) {
      setTimeout(check, 30);
      return;
    }
    w.stop = true;
    const report: ReloadReport = {
      blankFrames: w.blank,
      frames: w.frames,
      scrollTopBefore: w.top,
      scrollTopAfter: viewer.scrollTop,
      zoomBefore: w.zoom,
      zoomAfter: scale,
      durationMs: Math.round(performance.now() - w.start),
    };
    post({ type: 'reload-report', report });
  };
  check();
}

function reportFirstPaint(): void {
  if (firstPaintReported) return;
  firstPaintReported = true;
  const scan = pendingSizeScan;
  pendingSizeScan = undefined;
  if (scan) setTimeout(scan, 50);
  if (loadedIsReload) finishReloadWatch();
  currentTimes.firstPaint = Date.now();
  if (pdfDoc) {
    post({ type: 'loaded', pages: pdfDoc.numPages, version: loadedVersion, reload: loadedIsReload, times: currentTimes as LoadTimes });
  }
}

// ---------------------------------------------------------------- loading

let loadedVersion = 0;
let loadedIsReload = false;

async function ensureWorker(base: string): Promise<void> {
  if (workerBlobUrl) return;
  // The webview origin differs from the resource origin, so new Worker(url) would be a cross-origin
  // construction. Fetch the script and run it from a blob URL (allowed by worker-src blob:).
  const src = await (await fetch(`${base}pdf.worker.min.mjs`)).text();
  workerBlobUrl = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
  pdfjs.GlobalWorkerOptions.workerPort = new Worker(workerBlobUrl, { type: 'module', name: 'pdfjs' });
}

async function openDocument(url: string, version: number, isReload: boolean, restore?: ViewState): Promise<void> {
  if (!opts) return;
  const seq = ++loadSeq;
  if (isReload) startReloadWatch();
  const loadStart = Date.now();
  try {
    // The worker script (1.3 MB) and the PDF load in parallel.
    const [, data] = await Promise.all([
      ensureWorker(opts.resourceBase),
      (async () => {
        const resp = await fetch(url, { cache: 'no-store' });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        return new Uint8Array(await resp.arrayBuffer());
      })(),
    ]);
    const fetchDone = Date.now();
    const task = pdfjs.getDocument({
      data,
      cMapUrl: `${opts.resourceBase}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${opts.resourceBase}standard_fonts/`,
      wasmUrl: `${opts.resourceBase}wasm/`,
      // The worker is started from a blob URL, and its fetches to vscode-resource URLs do not go through the
      // webview's service worker (a wasm request took 30 s and returned an error body). Fetch from the main thread.
      useWorkerFetch: false,
    });
    const doc = await task.promise;
    if (seq !== loadSeq) {
      void doc.loadingTask.destroy();
      return;
    }
    const first = await doc.getPage(1);
    if (seq !== loadSeq) {
      void doc.loadingTask.destroy();
      return;
    }
    const docReady = Date.now();
    const vp = first.getViewport({ scale: 1 });
    applyDocument(doc, vp.width, vp.height, isReload, restore);
    hideStatus();
    firstPaintReported = false;
    loadedVersion = version;
    loadedIsReload = isReload;
    currentTimes = { scriptStart, loadStart, fetchDone, docReady };
    pendingSizeScan = () => void loadAllPageSizes(doc, seq);
  } catch (e) {
    if (seq !== loadSeq) return;
    const message = (e as Error).message;
    if (isReload && pdfDoc) {
      toast(`Could not reload the PDF: ${message}`);
    } else {
      showStatus('error', 'Failed to load PDF', message);
    }
    post({ type: 'error', message });
  }
}

function applyDocument(doc: PDFDocumentProxy, wPt: number, hPt: number, isReload: boolean, restore?: ViewState): void {
  const anchor = isReload && slots.length > 0 ? getAnchor(0) : undefined;
  const savedLeft = viewer.scrollLeft;
  const old = pdfDoc;
  for (const s of slots) cancelRender(s);
  renderQueue.clear();
  pdfDoc = doc;
  docId++;

  // Reuse page elements: the old canvases stay on screen until each page re-renders.
  while (slots.length > doc.numPages) {
    const s = slots.pop();
    if (s) {
      releaseSlot(s);
      s.el.remove();
    }
  }
  for (let n = slots.length + 1; n <= doc.numPages; n++) {
    const el = document.createElement('div');
    el.className = 'page';
    el.dataset.page = String(n);
    pagesEl.appendChild(el);
    slots.push({ n, el, wPt, hPt, top: 0, height: 0, canvasScale: 0, canvasDoc: 0, canvasBytes: 0, queued: false, rendering: false, lastUse: 0 });
  }
  for (const s of slots) {
    s.wPt = wPt;
    s.hPt = hPt;
    s.queued = false;
    s.rendering = false;
  }
  pageCount.textContent = String(doc.numPages);
  pageInput.max = String(doc.numPages);

  if (!isReload) {
    // First load: restore the saved view or start at the top, fit to width by default.
    const mode = restore?.zoom ?? 'width';
    zoomMode = mode;
    scale = computeScale(mode);
    layout();
    syncZoomUi();
    if (restore) {
      post({ type: 'log', message: `restoring page ${restore.page} zoom ${String(restore.zoom)}` });
      restoreAnchor({ index: clamp(restore.page - 1, 0, slots.length - 1), fraction: restore.fraction }, 0);
    } else viewer.scrollTop = 0;
  } else {
    scale = computeScale(zoomMode);
    layout();
    syncZoomUi();
    if (anchor) restoreAnchor(anchor, 0);
    viewer.scrollLeft = savedLeft;
  }
  if (old) {
    // Release the old document after its render tasks were cancelled above.
    void old.loadingTask.destroy();
  }
  // Pages that are off screen hold the old document's pixels: drop them now.
  const [first, last] = visibleRange(viewer.clientHeight);
  slots.forEach((s, i) => {
    if ((i < first || i > last) && s.canvas) releaseSlot(s);
  });
  scheduleUpdate();
}

/** Documents up to this many pages get a background scan of page sizes; larger ones discover sizes while rendering. */
const SIZE_SCAN_MAX_PAGES = 200;

/**
 * Page sizes beyond the first, for small documents. Sequential, so render requests interleave in the worker's
 * queue: on a 608-page book a parallel scan took 30 s and delayed the first page by the same amount.
 */
async function loadAllPageSizes(doc: PDFDocumentProxy, seq: number): Promise<void> {
  if (doc.numPages > SIZE_SCAN_MAX_PAGES) return;
  const t0 = performance.now();
  let changed = false;
  for (let n = 2; n <= doc.numPages; n++) {
    if (seq !== loadSeq) return;
    const p = await doc.getPage(n);
    const v = p.getViewport({ scale: 1 });
    p.cleanup();
    const s = slots[n - 1];
    if (s && (Math.abs(v.width - s.wPt) > 0.01 || Math.abs(v.height - s.hPt) > 0.01)) {
      s.wPt = v.width;
      s.hPt = v.height;
      changed = true;
    }
    if (n % 16 === 0) await new Promise((r) => setTimeout(r, 0));
  }
  if (changed) {
    const anchor = getAnchor(0);
    scale = computeScale(zoomMode);
    layout();
    restoreAnchor(anchor, 0);
    scheduleUpdate();
  }
  post({ type: 'log', message: `page sizes ${doc.numPages} pages in ${(performance.now() - t0).toFixed(0)} ms, changed=${changed}` });
}

// ---------------------------------------------------------------- status and toast

function showStatus(kind: 'info' | 'error', text: string, log?: string): void {
  statusEl.className = `visible ${kind}`;
  statusEl.replaceChildren();
  const t = document.createElement('div');
  t.className = 'title';
  t.textContent = text;
  statusEl.appendChild(t);
  if (log) {
    const pre = document.createElement('pre');
    pre.textContent = log;
    statusEl.appendChild(pre);
  }
}

function hideStatus(): void {
  statusEl.className = '';
}

let toastTimer: number | undefined;
function toast(text: string): void {
  toastEl.textContent = text;
  toastEl.classList.add('visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove('visible'), 4000);
}

// ---------------------------------------------------------------- navigation and state

function currentPage(): number {
  return getAnchor(0.5).index + 1;
}

function updatePageIndicator(): void {
  if (document.activeElement !== pageInput) pageInput.value = String(currentPage());
}

function scrollToPage(n: number): void {
  const s = slots[clamp(n, 1, slots.length) - 1];
  if (s) viewer.scrollTop = s.top - PAD;
}

let stateTimer: number | undefined;
let hostStateTimer: number | undefined;
function saveState(): void {
  window.clearTimeout(stateTimer);
  stateTimer = window.setTimeout(() => {
    if (slots.length === 0) return;
    const a = getAnchor(0);
    const state: ViewState = { pdf: pdfPath, zoom: typeof zoomMode === 'string' ? zoomMode : scale, page: a.index + 1, fraction: a.fraction };
    vscode.setState(state);
    window.clearTimeout(hostStateTimer);
    hostStateTimer = window.setTimeout(() => post({ type: 'state', state }), 300);
  }, 120);
}

viewer.addEventListener(
  'scroll',
  () => {
    scheduleUpdate();
    saveState();
  },
  { passive: true },
);

new ResizeObserver(() => {
  // Deferred a frame: changing layout inside the callback raises "ResizeObserver loop completed with undelivered notifications".
  requestAnimationFrame(() => {
    if (typeof zoomMode === 'string' && slots.length > 0) setZoom(zoomMode, 0);
    else scheduleUpdate();
  });
}).observe(viewer);

// ---------------------------------------------------------------- toolbar and input

pageInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const n = Number.parseInt(pageInput.value, 10);
    if (Number.isFinite(n)) scrollToPage(n);
    pageInput.blur();
  } else if (e.key === 'Escape') {
    pageInput.value = String(currentPage());
    pageInput.blur();
  }
});
pageInput.addEventListener('focus', () => pageInput.select());
pageInput.addEventListener('blur', updatePageIndicator);

zoomSelect.addEventListener('change', () => {
  const v = zoomSelect.value;
  if (v === 'width' || v === 'page') setZoom(v);
  else setZoom(Number(v) / 100);
});

function stepZoom(dir: 1 | -1): void {
  const presets = [25, 50, 75, 100, 125, 150, 200, 300, 400];
  const cur = Math.round(scale * 100);
  const next = dir > 0 ? presets.find((p) => p > cur + 1) : [...presets].reverse().find((p) => p < cur - 1);
  if (next) setZoom(next / 100);
}

$('zoomIn').addEventListener('click', () => stepZoom(1));
$('zoomOut').addEventListener('click', () => stepZoom(-1));
$('prevPage').addEventListener('click', () => scrollToPage(currentPage() - 1));
$('nextPage').addEventListener('click', () => scrollToPage(currentPage() + 1));
$('syncBtn').addEventListener('click', () => post({ type: 'command', command: 'forwardSync' }));
$('compileBtn').addEventListener('click', () => post({ type: 'command', command: 'compile' }));
followBtn.addEventListener('click', () => post({ type: 'command', command: 'toggleFollow' }));

function setFollow(v: boolean): void {
  followCursor = v;
  followBtn.setAttribute('aria-pressed', String(v));
}

// Pinch and Ctrl+wheel zoom. The page sizes change at once and the canvases are re-rendered once the
// gesture pauses, so the stretched pixels are the only cost while it runs.
viewer.addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const f = Math.exp(-e.deltaY * 0.01);
    const rect = viewer.getBoundingClientRect();
    const at = clamp((e.clientY - rect.top) / viewer.clientHeight, 0, 1);
    setZoom(clamp(scale * f, MIN_ZOOM, MAX_ZOOM), at);
  },
  { passive: false },
);

window.addEventListener('keydown', (e) => {
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (mod && (e.key === '=' || e.key === '+')) {
    e.preventDefault();
    stepZoom(1);
  } else if (mod && e.key === '-') {
    e.preventDefault();
    stepZoom(-1);
  } else if (mod && e.key === '0') {
    e.preventDefault();
    setZoom('width');
  } else if (e.target === document.body || e.target === viewer) {
    if (e.key === 'Home') scrollToPage(1);
    else if (e.key === 'End') scrollToPage(slots.length);
  }
  if ((isMac ? e.metaKey : e.ctrlKey) && !e.altKey) document.body.classList.add('xsync-armed');
});
window.addEventListener('keyup', () => document.body.classList.remove('xsync-armed'));
window.addEventListener('blur', () => document.body.classList.remove('xsync-armed'));

// ---------------------------------------------------------------- inverse sync

pagesEl.addEventListener('click', (e) => {
  const armed = isMac ? e.metaKey : e.ctrlKey;
  if (!armed) return;
  const pageEl = (e.target as HTMLElement).closest<HTMLElement>('.page');
  if (!pageEl) return;
  const s = slots[Number(pageEl.dataset.page) - 1];
  if (!s) return;
  e.preventDefault();
  window.getSelection()?.removeAllRanges();
  const rect = pageEl.getBoundingClientRect();
  const x = ((e.clientX - rect.left) / rect.width) * s.wPt;
  const y = ((e.clientY - rect.top) / rect.height) * s.hPt;
  const dot = document.createElement('div');
  dot.className = 'sync-dot';
  dot.style.left = `${e.clientX - rect.left}px`;
  dot.style.top = `${e.clientY - rect.top}px`;
  pageEl.appendChild(dot);
  dot.addEventListener('animationend', () => dot.remove());
  window.setTimeout(() => dot.remove(), 1000);
  post({ type: 'inverse', page: s.n, x, y });
});

// ---------------------------------------------------------------- forward sync

function forwardTo(page: number, x: number, y: number, h: number, w: number | undefined, highlight: boolean): void {
  const s = slots[page - 1];
  if (!s) return;
  const cs = cssScale();
  const yCss = (y / s.hPt) * s.height;
  viewer.scrollTop = Math.max(0, s.top + yCss - viewer.clientHeight / 3);
  const xCss = x * cs;
  if (xCss < viewer.scrollLeft || xCss > viewer.scrollLeft + viewer.clientWidth) {
    viewer.scrollLeft = Math.max(0, xCss - viewer.clientWidth / 2);
  }
  if (!highlight) return;
  s.el.querySelectorAll('.sync-hl').forEach((n) => n.remove());
  const band = document.createElement('div');
  band.className = 'sync-hl';
  // SyncTeX's y is the baseline of the box, so the text sits above it: the band spans [y - H, y].
  const bandH = Math.max(h * cs + 2, 8);
  band.style.top = `${clamp(yCss - h * cs - 1, 0, s.height - bandH)}px`;
  band.style.height = `${bandH}px`;
  if (w !== undefined && w > 0) {
    band.style.left = `${x * cs}px`;
    band.style.right = 'auto';
    band.style.width = `${w * cs}px`;
  }
  s.el.appendChild(band);
  band.addEventListener('animationend', () => band.remove());
  window.setTimeout(() => band.remove(), 2000);
  scheduleUpdate();
}

// ---------------------------------------------------------------- hidden handling

function setVisible(v: boolean): void {
  const was = visible;
  visible = v;
  window.clearTimeout(trimTimer);
  if (v) {
    scheduleUpdate();
    if (!was) {
      const t0 = performance.now();
      const check = (): void => {
        const [a, b] = visibleRange(0);
        let blank = false;
        for (let i = a; i <= b; i++) if (slots[i] && !slots[i]?.canvas) blank = true;
        if (blank && performance.now() - t0 < 10_000) requestAnimationFrame(check);
        else post({ type: 'shown', ms: Math.round(performance.now() - t0) });
      };
      requestAnimationFrame(check);
    }
    return;
  }
  const ms = opts?.hiddenTrimMs ?? 0;
  if (ms > 0) {
    trimTimer = window.setTimeout(() => {
      renderQueue.clear();
      for (const s of slots) releaseSlot(s);
      post({ type: 'log', message: 'trimmed rendered pages while hidden' });
    }, ms);
  }
}

// ---------------------------------------------------------------- benchmark

function jsHeap(): number | undefined {
  const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  return m?.usedJSHeapSize;
}

async function runScrollBench(name: string, o: BenchOptions): Promise<void> {
  if (o.zoom !== undefined) setZoom(o.zoom);
  await new Promise((r) => setTimeout(r, 200));
  scrollToPage(o.startPage ?? 1);
  await new Promise((r) => setTimeout(r, 400));
  renderStats.length = 0;
  const pxPerSec = o.pxPerSec ?? 2400;
  const maxMs = o.maxMs ?? 12_000;
  const dts: number[] = [];
  let blankFrames = 0;
  let blankSlotFrames = 0;
  let last = performance.now();
  const start = last;
  const startTop = viewer.scrollTop;
  let pos = startTop;
  const heap0 = jsHeap();
  await new Promise<void>((resolve) => {
    const tick = (now: number): void => {
      const dt = now - last;
      last = now;
      if (dts.length > 0 || dt < 1000) dts.push(dt);
      pos += (pxPerSec * dt) / 1000;
      const max = viewer.scrollHeight - viewer.clientHeight;
      viewer.scrollTop = Math.min(pos, max);
      const [a, b] = visibleRange(0);
      let blank = 0;
      for (let i = a; i <= b; i++) {
        const s = slots[i];
        if (s && !s.canvas) blank++;
      }
      if (blank > 0) blankFrames++;
      blankSlotFrames += blank;
      if (now - start > maxMs || pos >= max) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const elapsed = performance.now() - start;
  const sorted = [...dts].sort((x, y) => x - y);
  const q = (p: number): number => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
  const rs = [...renderStats].sort((x, y) => x.ms - y.ms);
  const result = {
    options: o,
    zoomScale: scale,
    dpr: window.devicePixelRatio,
    textLayer: opts?.textLayer,
    pagesTotal: slots.length,
    scrolledPx: Math.round(viewer.scrollTop - startTop),
    elapsedMs: Math.round(elapsed),
    frames: dts.length,
    fps: Number(((dts.length / elapsed) * 1000).toFixed(1)),
    frameMs: { p50: q(0.5), p95: q(0.95), p99: q(0.99), max: Math.max(...dts) },
    framesOver33ms: dts.filter((d) => d > 33.4).length,
    framesOver100ms: dts.filter((d) => d > 100).length,
    blankFrames,
    blankSlotFrames,
    pagesRendered: renderStats.length,
    renderMs: { p50: rs[Math.floor(rs.length * 0.5)]?.ms ?? 0, p95: rs[Math.floor(rs.length * 0.95)]?.ms ?? 0, max: rs[rs.length - 1]?.ms ?? 0 },
    canvasesAlive: slots.filter((s) => s.canvas).length,
    canvasMB: Math.round(slots.reduce((t, s) => t + s.canvasBytes, 0) / 1048576),
    jsHeapMB: { before: heap0 === undefined ? null : Math.round(heap0 / 1048576), after: jsHeap() === undefined ? null : Math.round((jsHeap() ?? 0) / 1048576) },
  };
  post({ type: 'bench-result', name, result });
}

// ---------------------------------------------------------------- host messages

window.addEventListener('message', (ev: MessageEvent<HostToWebview>) => {
  const m = ev.data;
  switch (m.type) {
    case 'load':
      post({ type: 'log', message: `dpr=${window.devicePixelRatio} inner=${window.innerWidth}x${window.innerHeight}` });
      opts = m.opts;
      pdfPath = m.pdfPath;
      setFollow(m.opts.followCursor);
      void openDocument(m.url, m.version, false, vscode.getState() ?? m.restore);
      break;
    case 'reload':
      void openDocument(m.url, m.version, true);
      break;
    case 'status':
      if (m.kind === 'clear') hideStatus();
      else showStatus(m.kind, m.text, m.log);
      break;
    case 'forward':
      forwardTo(m.page, m.x, m.y, m.h, m.w, m.highlight);
      break;
    case 'visibility':
      setVisible(m.visible);
      break;
    case 'followCursor':
      setFollow(m.value);
      break;
    case 'bench':
      void runScrollBench(m.name, m.options);
      break;
  }
});

post({ type: 'ready' });
