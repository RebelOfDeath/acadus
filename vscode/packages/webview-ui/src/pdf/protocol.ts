/**
 * Messages between the extension host and the PDF viewer webview. The file has no DOM and no editor
 * imports, so both sides import its types. E4's shared protocol (src/protocol/) can absorb it later.
 */

/** 'width' and 'page' are the fit modes; a number is a scale (1 is 100 percent). */
export type ZoomMode = 'width' | 'page' | number;

/** What the viewer keeps in `getState`/`setState` and the host keeps per PDF. */
export interface ViewState {
  zoom: ZoomMode;
  /** One-based page at the top of the viewport. */
  page: number;
  /** Fraction (0 to 1) of that page that is above the top of the viewport. */
  fraction: number;
  /** The same position in PDF points from the page's top, for core's view state service. */
  yPt?: number;
  /** Absolute path of the PDF, so a restored panel knows what to open. */
  pdf?: string;
}

/** Why the viewer is not showing pages. */
export type StatusKind = 'info' | 'error' | 'clear';

export interface ViewerOptions {
  /** Render the selectable text layer (needed for Cmd/Ctrl+click on text, copy and find). */
  textLayer: boolean;
  /** Webview-safe base URI of the folder that holds the worker and the wasm files, with a trailing slash. */
  resourceBase: string;
  /** Page canvas byte budget. */
  cacheBytes: number;
  /** Follow the source caret (forward SyncTeX). The viewer shows the toggle state. */
  followCaret: boolean;
  /** Which chrome to show: the editor and the preview both have the sync buttons, only a manuscript PDF can compile. */
  canCompile: boolean;
  canSync: boolean;
}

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

export type ViewerCommand =
  'find' | 'zoomIn' | 'zoomOut' | 'fitWidth' | 'fitPage' | 'nextPage' | 'prevPage';

export type HostToWebview =
  | {
      type: 'load';
      url: string;
      version: number;
      fileName: string;
      pdfPath: string;
      restore?: ViewState;
      opts: ViewerOptions;
      stale: boolean;
    }
  | { type: 'reload'; url: string; version: number }
  | { type: 'status'; kind: StatusKind; text: string; log?: string }
  | { type: 'stale'; stale: boolean; compiling: boolean }
  | { type: 'compileError'; summary: string; log: string }
  | {
      type: 'forward';
      page: number;
      x: number;
      y: number;
      h: number;
      w?: number;
      highlight: boolean;
    }
  | { type: 'visibility'; visible: boolean }
  | { type: 'followCaret'; value: boolean }
  | { type: 'command'; command: ViewerCommand }
  | { type: 'hint'; text: string };

export type HostCommand = 'forwardSync' | 'toggleFollow' | 'compile' | 'showLog' | 'openExternal';

export type WebviewToHost =
  | { type: 'ready' }
  | { type: 'loaded'; pages: number; version: number; reload: boolean; times: LoadTimes }
  | { type: 'inverse'; page: number; x: number; y: number }
  | { type: 'state'; state: ViewState }
  | { type: 'command'; command: HostCommand }
  | { type: 'error'; message: string }
  | { type: 'log'; message: string }
  | { type: 'reload-report'; report: ReloadReport }
  | { type: 'dismissHint' };
