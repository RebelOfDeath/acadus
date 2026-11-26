import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import * as vscode from 'vscode';
import type {
  HostToWebview,
  LoadTimes,
  ReloadReport,
  ViewState,
  WebviewToHost,
} from '@acadus/webview-ui/src/pdf/protocol';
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
  private disposed = false;
  private readonly infoData: SessionInfo;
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

    this.disposables.push(
      webview.onDidReceiveMessage((m: WebviewToHost) => void this.onMessage(m)),
      panel.onDidChangeViewState(() => {
        if (panel.visible === this.visible) return;
        this.visible = panel.visible;
        this.infoData.visible = this.visible;
        this.post({ type: 'visibility', visible: this.visible });
      }),
      panel.onDidDispose(() => this.dispose()),
    );
    this.watchPdf(pdfDir);
    const backend = this.backend();
    this.backendSubscription = backend.onEvent((e) => {
      if (this.disposed) return;
      switch (e.type) {
        case 'compileStarted':
          if (this.canCompile) this.post({ type: 'stale', stale: this.stale, compiling: true });
          break;
        case 'compileFinished':
          if (e.success) this.post({ type: 'status', kind: 'clear', text: '' });
          else this.post({ type: 'compileError', summary: e.outcome.summary, log: e.outcome.log });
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

  post(m: HostToWebview): void {
    if (this.disposed) return;
    this.infoData.messages.push(m.type);
    if (this.infoData.messages.length > 200) this.infoData.messages.shift();
    void this.panel.webview.postMessage(m);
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
      this.post({ type: 'status', kind: 'info', text: TEXT.noPdf });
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
      this.post({ type: 'reload', url, version });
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
    this.post({
      type: 'load',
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
      this.post({ type: 'hint', text: TEXT.hint });
  }

  /** Recompute whether the PDF is out of date and tell the banner (MAN-55). */
  async refreshStale(): Promise<void> {
    if (this.disposed || !this.canCompile) return;
    const backend = this.backend();
    const current = await backend.isPdfCurrent(this.pdfPath).catch(() => true);
    if (this.disposed) return;
    this.stale = !current;
    this.post({ type: 'stale', stale: this.stale, compiling: backend.isCompiling });
  }

  showStatus(kind: 'info' | 'error' | 'clear', text: string, log?: string): void {
    this.post({ type: 'status', kind, text, ...(log ? { log } : {}) });
  }

  // ------------------------------------------------------------ messages from the webview

  private async onMessage(m: WebviewToHost): Promise<void> {
    switch (m.type) {
      case 'ready':
        this.ready = true;
        this.infoData.readyCount++;
        // A webview that was destroyed while hidden and then recreated asks again: send a full load, and the
        // viewer restores page and zoom from getState().
        this.loadedOnce = false;
        void this.settleAndLoad();
        break;
      case 'loaded':
        this.infoData.pages = m.pages;
        this.infoData.lastTimes = m.times;
        for (const w of this.waiters.loaded.splice(0)) w();
        break;
      case 'state':
        this.infoData.lastState = m.state;
        this.ctx.viewStates.set(this.pdfPath, m.state);
        this.backend().recordView?.(this.pdfPath, m.state.page, m.state.yPt ?? 0);
        break;
      case 'inverse':
        await this.inverse(m.page, m.x, m.y);
        break;
      case 'command':
        this.runCommand(m.command);
        break;
      case 'error':
        this.infoData.problems.push(m.message);
        this.ctx.log.warn(`PDF viewer: ${m.message}`);
        break;
      case 'log':
        if (m.message.startsWith('CSP violation')) this.infoData.problems.push(m.message);
        else if (this.infoData.notes.length < 50) this.infoData.notes.push(m.message);
        this.ctx.log.debug(`PDF viewer: ${m.message}`);
        break;
      case 'reload-report':
        this.infoData.reloadReports.push(m.report);
        for (const w of this.waiters.reloaded.splice(0)) w(m.report);
        break;
      case 'dismissHint':
        this.ctx.dismissHint();
        break;
    }
  }

  private runCommand(
    command: 'forwardSync' | 'toggleFollow' | 'compile' | 'showLog' | 'openExternal',
  ): void {
    switch (command) {
      case 'forwardSync':
        void this.ctx.forwardSyncActive();
        break;
      case 'toggleFollow':
        void this.ctx.toggleFollowCaret();
        break;
      case 'compile':
        void vscode.commands.executeCommand('acadus.compile', this.pdfPath);
        break;
      case 'showLog':
        void vscode.commands.executeCommand('acadus.pdf.showCompileLog', this.pdfPath);
        break;
      case 'openExternal':
        void vscode.env.openExternal(vscode.Uri.file(this.pdfPath));
        break;
    }
  }

  /** Inverse SyncTeX: the click's page and point go to `synctex edit`, the source opens at that line and flashes. */
  private async inverse(page: number, x: number, y: number): Promise<void> {
    const loc = await this.backend().inverse(page, x, y, this.pdfPath);
    if (!loc) {
      void vscode.window.setStatusBarMessage('SyncTeX: no source found at that position', 3000);
      return;
    }
    this.ctx.lastInverseAt = Date.now();
    await openSource(loc, this.panel.viewColumn);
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
