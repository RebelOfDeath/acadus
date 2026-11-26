import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import * as vscode from 'vscode';
import type { EventName, EventPayload, PayloadArgs, WithCommon } from '@acadus/webview-ui/protocol';
import type {
  LoadTimes,
  PdfProtocol,
  ReloadReport,
  ViewState,
} from '@acadus/webview-ui/pdf/protocol';
import { ViewEndpoint, commandHandler } from '../views/messaging';
import type { PdfContext } from './context';
import { makeNonce, viewerHtml } from './html';
import type { Disposable, PdfBackend } from './PdfBackend';
import { waitUntilSettled } from './pdfFile';
import { openSource } from './openSource';
import { pdfKey } from './ViewStateStore';

/** Texts of the preview, the same as the plugin's (MAN-54, MAN-61). */
export const TEXT = {
  noPdf: 'No PDF yet. Compile to preview.',
  hint: 'Double-click the PDF, or Cmd/Ctrl+click, to jump to the source line. The caret follows into the PDF automatically.',
} as const;

export type SessionKind = 'editor' | 'preview';

/** The page cache budget of one viewer: 96 MB of canvases (decision L18). */
export const CACHE_BYTES = 96 * 1024 * 1024;

/** What the integration tests and the status commands can read from a session. */
export interface SessionInfo {
  kind: SessionKind;
  pdf: string;
  visible: boolean;
  /** The webview said it is ready, at least once. */
  readyCount: number;
  loads: number;
  reloads: number;
  pages: number;
  lastState: ViewState | undefined;
  lastTimes: LoadTimes | undefined;
  reloadReports: ReloadReport[];
  stale: boolean;
  /** Errors and CSP violations the webview reported. */
  problems: string[];
  /** Other messages the webview logged, such as a document that needs fonts Acadus does not ship. */
  notes: string[];
  messages: string[];
}

/**
 * One viewer: a webview that shows one PDF, watches it for changes, answers inverse SyncTeX clicks and shows the
 * out-of-date banner. Used for the custom editor on `.pdf` files and for the preview beside a `.tex` editor.
 */
export class ViewerSession implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private backendSubscription: Disposable | undefined;
  private ready = false;
  private loadedOnce = false;
  private pendingReload: ReturnType<typeof setTimeout> | undefined;
  private version = 0;
  private visible: boolean;
  private canCompile = false;
  private stale = false;
  /** A compile is running: set by the backend's events, since the backend still reports it running while it publishes the end. */
  private compiling = false;
  private disposed = false;
  private readonly infoData: SessionInfo;
  private readonly endpoint: ViewEndpoint<PdfProtocol>;
  /** Keys of this PDF's path and its real path, to match a path in either form. */
  private readonly keys = new Set<string>();
  private readonly waiters: { loaded: (() => void)[]; reloaded: ((r: ReloadReport) => void)[] } = {
    loaded: [],
    reloaded: [],
  };

  constructor(
    private readonly ctx: PdfContext,
    readonly panel: vscode.WebviewPanel,
    readonly pdfPath: string,
    readonly kind: SessionKind,
    private readonly restore?: ViewState,
  ) {
    this.visible = panel.visible;
    this.infoData = {
      kind,
      pdf: pdfPath,
      visible: panel.visible,
      readyCount: 0,
      loads: 0,
      reloads: 0,
      pages: 0,
      lastState: undefined,
      lastTimes: undefined,
      reloadReports: [],
      stale: false,
      problems: [],
      notes: [],
      messages: [],
    };
    ctx.sessions.add(this);
    this.keys.add(pdfKey(pdfPath));
    void realpath(pdfPath).then(
      (real) => this.keys.add(pdfKey(real)),
      () => undefined,
    );
    const webview = panel.webview;
    const pdfDir = vscode.Uri.file(path.dirname(pdfPath));
    const assets = this.assets();
    webview.options = { enableScripts: true, localResourceRoots: [assets, pdfDir] };
    webview.html = viewerHtml({
      cspSource: webview.cspSource,
      assetBase: webview.asWebviewUri(assets).toString().replace(/\/$/, ''),
      nonce: makeNonce(),
      title: path.basename(pdfPath),
      language: vscode.env.language,
    });

    this.endpoint = new ViewEndpoint<PdfProtocol>(webview, {
      requests: {
        inverse: (p) => this.inverse(p.page, p.x, p.y),
        // A path in the arguments becomes a URI: the shell's commands pick the folder from one (`acadus.compile` compiles
        // the folder of this PDF, not the first project that is open).
        command: commandHandler((id, args) =>
          vscode.commands.executeCommand(
            id,
            ...args.map((a) =>
              typeof a === 'string' && path.isAbsolute(a) ? vscode.Uri.file(a) : a,
            ),
          ),
        ),
      },
      notifications: {
        ready: () => this.onReady(),
        loaded: (m) => {
          this.infoData.pages = m.pages;
          this.infoData.lastTimes = m.times;
          for (const w of this.waiters.loaded.splice(0)) w();
        },
        viewState: ({ state }) => {
          this.infoData.lastState = state;
          this.ctx.viewStates.set(this.pdfPath, state);
          this.backend().recordView?.(this.pdfPath, state.page, state.yPt ?? 0);
        },
        reloadReport: ({ report }) => {
          this.infoData.reloadReports.push(report);
          for (const w of this.waiters.reloaded.splice(0)) w(report);
        },
        log: ({ message }) => {
          if (message.startsWith('CSP violation')) this.infoData.problems.push(message);
          else if (this.infoData.notes.length < 50) this.infoData.notes.push(message);
          this.ctx.log.debug(`PDF viewer: ${message}`);
        },
        error: ({ message }) => {
          this.infoData.problems.push(message);
          this.ctx.log.warn(`PDF viewer: ${message}`);
        },
        dismissHint: () => this.ctx.dismissHint(),
        openExternal: () => void vscode.env.openExternal(vscode.Uri.file(this.pdfPath)),
      },
      log: ctx.log,
    });
    this.disposables.push(
      panel.onDidChangeViewState(() => {
        if (panel.visible === this.visible) return;
        this.visible = panel.visible;
        this.infoData.visible = this.visible;
        this.emit('visibility', { visible: this.visible });
      }),
      panel.onDidDispose(() => this.dispose()),
    );
    this.watchPdf(pdfDir);
    const backend = this.backend();
    this.backendSubscription = backend.onEvent((e) => {
      if (this.disposed) return;
      switch (e.type) {
        case 'compileStarted':
          this.compiling = true;
          if (this.canCompile) this.emit('stale', { stale: this.stale, compiling: true });
          break;
        case 'compileFinished':
          this.compiling = false;
          if (e.success) this.emit('status', { kind: 'clear', text: '' });
          else this.emit('compileError', { summary: e.outcome.summary, log: e.outcome.log });
          void this.refreshStale();
          break;
        case 'pdfStateChanged':
          void this.refreshStale();
          break;
      }
    });
  }

  private assets(): vscode.Uri {
    return vscode.Uri.joinPath(this.ctx.extensionUri, 'media', 'webview', 'pdf');
  }

  private backend(): PdfBackend {
    return this.ctx.backends.forPath(this.pdfPath);
  }

  get isVisible(): boolean {
    return this.visible;
  }

  get info(): SessionInfo {
    return { ...this.infoData, stale: this.stale };
  }

  /** Push an event to the viewer. */
  emit<K extends EventName<WithCommon<PdfProtocol>>>(
    name: K,
    ...payload: PayloadArgs<EventPayload<WithCommon<PdfProtocol>, K>>
  ): void {
    if (this.disposed) return;
    this.infoData.messages.push(name);
    if (this.infoData.messages.length > 200) this.infoData.messages.shift();
    void this.endpoint.emit(name, ...payload);
  }

  // ------------------------------------------------------------ watching and loading

  private watchPdf(dir: vscode.Uri): void {
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(dir, path.basename(this.pdfPath)),
    );
    const onEvent = (): void => {
      clearTimeout(this.pendingReload);
      this.pendingReload = setTimeout(() => void this.settleAndLoad(), 150);
    };
    this.disposables.push(watcher, watcher.onDidChange(onEvent), watcher.onDidCreate(onEvent));
  }

  private async settleAndLoad(): Promise<void> {
    if (!this.ready || this.disposed) return;
    const settled = await waitUntilSettled(this.pdfPath);
    if (this.disposed) return;
    if (settled.kind === 'missing') {
      this.emit('status', { kind: 'info', text: TEXT.noPdf });
      await this.refreshStale();
      return;
    }
    if (settled.kind === 'unsettled') {
      this.ctx.log.warn(`PDF ${this.pdfPath} never settled`);
      return;
    }
    await this.send(settled.mtimeMs);
  }

  private async send(mtimeMs: number): Promise<void> {
    const url = this.panel.webview
      .asWebviewUri(vscode.Uri.file(this.pdfPath))
      .with({ query: `v=${Math.round(mtimeMs)}` })
      .toString();
    const version = ++this.version;
    if (this.loadedOnce) {
      this.infoData.reloads++;
      this.emit('reload', { url, version });
      void this.refreshStale();
      return;
    }
    this.loadedOnce = true;
    const backend = this.backend();
    const root = await backend.rootForPdf(this.pdfPath);
    this.canCompile = root !== undefined;
    const [syncAvailable, hasSyncData, current] = await Promise.all([
      backend.isSyncTexAvailable(),
      hasSynctexData(this.pdfPath),
      this.canCompile ? backend.isPdfCurrent(this.pdfPath) : Promise.resolve(true),
    ]);
    if (this.disposed) return;
    this.stale = !current;
    const restore = this.restore ?? this.ctx.viewStates.get(this.pdfPath);
    this.infoData.loads++;
    this.emit('load', {
      url,
      version,
      fileName: path.basename(this.pdfPath),
      pdfPath: this.pdfPath,
      ...(restore ? { restore } : {}),
      opts: {
        textLayer: true,
        resourceBase: this.panel.webview
          .asWebviewUri(this.assets())
          .toString()
          .replace(/\/?$/, '/'),
        cacheBytes: CACHE_BYTES,
        followCaret: this.ctx.settings.followCaret(),
        canCompile: this.canCompile,
        canSync: syncAvailable && hasSyncData,
      },
      stale: this.stale,
    });
    if (!this.ctx.hintDismissed() && this.kind === 'preview')
      this.emit('hint', { text: TEXT.hint });
  }

  /** Recompute whether the PDF is out of date and tell the banner (MAN-55). */
  async refreshStale(): Promise<void> {
    if (this.disposed || !this.canCompile) return;
    const backend = this.backend();
    const current = await backend.isPdfCurrent(this.pdfPath).catch(() => true);
    if (this.disposed) return;
    this.stale = !current;
    this.emit('stale', { stale: this.stale, compiling: this.compiling });
  }

  showStatus(kind: 'info' | 'error' | 'clear', text: string, log?: string): void {
    this.emit('status', { kind, text, ...(log ? { log } : {}) });
  }

  // ------------------------------------------------------------ messages from the webview

  /** The webview started (the kit sends `ready` first): load the PDF. A recreated webview asks again. */
  private onReady(): void {
    this.ready = true;
    this.infoData.readyCount++;
    // A webview that was destroyed while hidden and then recreated sends `ready` again: send a full load, and the
    // viewer restores page and zoom from its saved state.
    this.loadedOnce = false;
    void this.settleAndLoad();
  }

  /** Inverse SyncTeX: the click's page and point go to `synctex edit`, the source opens at that line and flashes. */
  private async inverse(page: number, x: number, y: number): Promise<boolean> {
    const loc = await this.backend().inverse(page, x, y, this.pdfPath);
    if (!loc) {
      void vscode.window.setStatusBarMessage('SyncTeX: no source found at that position', 3000);
      return false;
    }
    this.ctx.lastInverseAt = Date.now();
    await openSource(loc, this.panel.viewColumn);
    return true;
  }

  // ------------------------------------------------------------ hooks for tests and commands

  whenLoaded(): Promise<void> {
    return new Promise((resolve) => this.waiters.loaded.push(resolve));
  }

  whenReloaded(): Promise<ReloadReport> {
    return new Promise((resolve) => this.waiters.reloaded.push(resolve));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    clearTimeout(this.pendingReload);
    this.backendSubscription?.dispose();
    this.ctx.sessions.delete(this);
    this.endpoint.dispose();
    for (const d of this.disposables.splice(0)) d.dispose();
  }

  /** Whether this viewer shows `pdfPath`, given as the path the editor uses or as the real path. */
  async matches(pdfPath: string): Promise<boolean> {
    if (this.keys.has(pdfKey(pdfPath))) return true;
    const real = await realpath(pdfPath).catch(() => undefined);
    return real !== undefined && this.keys.has(pdfKey(real));
  }
}

/** Whether SyncTeX data sits next to the PDF (`.synctex.gz` or `.synctex`). */
async function hasSynctexData(pdfPath: string): Promise<boolean> {
  const base = pdfPath.replace(/\.pdf$/i, '');
  for (const ext of ['.synctex.gz', '.synctex']) {
    try {
      await stat(base + ext);
      return true;
    } catch {
      /* try the next */
    }
  }
  return false;
}
