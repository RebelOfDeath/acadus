import type { ProtocolSpec } from '../protocol';

/**
 * Messages between the extension host and the PDF viewer webview: the viewer's {@link ProtocolSpec} (the kit's
 * envelope, `bootstrapView` and `ViewEndpoint` carry it), and the shapes that travel in it. The file has no DOM and no
 * editor imports, so both sides import its types.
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

/** The box of one typeset line in PDF points from the page's top left: `x` is its left edge, `y` its bottom edge. */
export interface SyncBox {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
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

/** The messages of the PDF viewer, with the ones every view has (`ready`, `error`, `command`, `toast`, `focus`) added by the kit. */
export interface PdfProtocol extends ProtocolSpec {
  requests: {
    /** A click on the page: the page and the point in PDF points. The host runs inverse SyncTeX and opens the source. True when it found one. */
    inverse: { params: { page: number; x: number; y: number }; result: boolean };
  };
  events: {
    /** The first document: the webview restores the saved view and opens it. */
    load: {
      url: string;
      version: number;
      fileName: string;
      pdfPath: string;
      restore?: ViewState;
      opts: ViewerOptions;
      stale: boolean;
    };
    /** The file changed on disk: open the new document in place of the old one. */
    reload: { url: string; version: number };
    status: { kind: StatusKind; text: string; log?: string };
    stale: { stale: boolean; compiling: boolean };
    compileError: { summary: string; log: string };
    /** `boxes` holds one box per typeset line, from its left (`x`) and bottom (`y`) edge; they are what gets marked. */
    forward: {
      page: number;
      x: number;
      y: number;
      h: number;
      w?: number;
      boxes?: SyncBox[];
      highlight: boolean;
    };
    visibility: { visible: boolean };
    followCaret: { value: boolean };
    viewerCommand: { command: ViewerCommand };
    hint: { text: string };
  };
  notifications: {
    loaded: { pages: number; version: number; reload: boolean; times: LoadTimes };
    /** The view position, a moment after the last scroll or zoom. */
    viewState: { state: ViewState };
    reloadReport: { report: ReloadReport };
    log: { message: string };
    dismissHint: void;
    openExternal: void;
  };
}
