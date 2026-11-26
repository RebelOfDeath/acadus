/** Messages between the extension host and the viewer webview. */

export interface ViewState {
  /** 'width', 'page', or a numeric scale (1 = 100%). */
  zoom: 'width' | 'page' | number;
  /** Absolute path of the PDF, so a restored panel knows what to open. */
  pdf?: string;
  /** One-based page at the top of the viewport. */
  page: number;
  /** Fraction (0 to 1) of that page that is above the top of the viewport. */
  fraction: number;
}

export type HostToWebview =
  | { type: 'load'; url: string; version: number; fileName: string; pdfPath: string; restore?: ViewState; opts: ViewerOptions }
  | { type: 'reload'; url: string; version: number }
  | { type: 'status'; kind: 'info' | 'error' | 'clear'; text: string; log?: string }
  | { type: 'forward'; page: number; x: number; y: number; h: number; w?: number; highlight: boolean }
  | { type: 'visibility'; visible: boolean }
  | { type: 'followCursor'; value: boolean }
  | { type: 'bench'; name: string; options: BenchOptions };

export type WebviewToHost =
  | { type: 'ready' }
  | { type: 'loaded'; pages: number; version: number; reload: boolean; times: LoadTimes }
  | { type: 'inverse'; page: number; x: number; y: number }
  | { type: 'state'; state: ViewState }
  | { type: 'command'; command: 'forwardSync' | 'toggleFollow' | 'compile' }
  | { type: 'error'; message: string }
  | { type: 'log'; message: string }
  | { type: 'shown'; ms: number }
  | { type: 'reload-report'; report: ReloadReport }
  | { type: 'bench-result'; name: string; result: unknown };

/** Epoch milliseconds (Date.now()) taken inside the webview, comparable with the host's clock. */
export interface LoadTimes {
  scriptStart: number;
  loadStart: number;
  fetchDone: number;
  docReady: number;
  firstPaint: number;
}

export interface ReloadReport {
  /** Frames between the reload starting and its pages being repainted in which a visible page had no canvas. */
  blankFrames: number;
  frames: number;
  scrollTopBefore: number;
  scrollTopAfter: number;
  zoomBefore: number;
  zoomAfter: number;
  durationMs: number;
}

export interface ViewerOptions {
  /** Render the selectable text layer. */
  textLayer: boolean;
  /** Base URI (webview-safe) for pdf.js resources: worker, cmaps, standard_fonts, wasm. */
  resourceBase: string;
  /** Page canvas byte budget. The plugin uses 192 MB for its page cache. */
  cacheBytes: number;
  /** Milliseconds a hidden (retained) webview waits before dropping rendered pages. */
  hiddenTrimMs: number;
  followCursor: boolean;
}

export interface BenchOptions {
  /** Scroll speed in CSS px per second. */
  pxPerSec?: number;
  /** Maximum duration of the scroll run. */
  maxMs?: number;
  /** One-based page to start from. */
  startPage?: number;
  /** Zoom to use: 'width', 'page' or a scale. */
  zoom?: 'width' | 'page' | number;
}
