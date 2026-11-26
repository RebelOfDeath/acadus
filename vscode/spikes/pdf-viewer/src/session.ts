import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { makeNonce, viewerHtml } from './html';
import type { BenchOptions, HostToWebview, ViewState, WebviewToHost } from './protocol';
import type { Registry } from './registry';
import { pdfLooksComplete } from './texRoot';

type Waiter<T> = { resolve: (v: T) => void };

/**
 * One viewer: a webview showing one PDF, watching it for changes and answering inverse SyncTeX clicks.
 * Used for both the custom editor on `.pdf` files and the preview beside a `.tex` editor.
 */
export class ViewerSession implements vscode.Disposable {
  readonly pdfPath: string;
  private readonly disposables: vscode.Disposable[] = [];
  private ready = false;
  private loadedOnce = false;
  private pendingReload: NodeJS.Timeout | undefined;
  private version = 0;
  private visible: boolean;
  private lastHostState: ViewState | undefined;
  private readonly waiters: { loaded: Waiter<void>[]; bench: Map<string, Waiter<unknown>>; shown: Waiter<number>[]; reload: Waiter<unknown>[] } = {
    loaded: [],
    bench: new Map(),
    shown: [],
    reload: [],
  };
  readonly createdAt = Date.now();

  constructor(
    private readonly registry: Registry,
    readonly panel: vscode.WebviewPanel,
    pdf: vscode.Uri,
    readonly kind: 'editor' | 'preview',
    private readonly restore?: ViewState,
  ) {
    this.pdfPath = pdf.fsPath;
    this.visible = panel.visible;
    registry.sessions.add(this);
    const webview = panel.webview;
    const pdfDir = vscode.Uri.file(path.dirname(this.pdfPath));
    webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(registry.ctx.extensionUri, 'dist', 'webview'), pdfDir],
    };
    webview.html = viewerHtml(webview, registry.ctx.extensionUri, makeNonce(), path.basename(this.pdfPath));
    registry.event('session-html-set', { mode: kind, pdf: this.pdfPath });

    this.disposables.push(
      webview.onDidReceiveMessage((m: WebviewToHost) => void this.onMessage(m)),
      panel.onDidChangeViewState(() => {
        if (panel.visible !== this.visible) {
          this.visible = panel.visible;
          registry.event('visibility', { visible: this.visible, pdf: this.pdfPath });
          this.post({ type: 'visibility', visible: this.visible });
        }
      }),
      panel.onDidDispose(() => this.dispose()),
    );
    this.startWatcher(pdfDir);
  }

  get isVisible(): boolean {
    return this.visible;
  }

  post(m: HostToWebview): void {
    void this.panel.webview.postMessage(m);
  }

  // ------------------------------------------------------------ watching and loading

  private startWatcher(dir: vscode.Uri): void {
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(dir, path.basename(this.pdfPath)));
    const onEvent = (): void => {
      this.registry.event('pdf-fs-event', { pdf: this.pdfPath });
      clearTimeout(this.pendingReload);
      this.pendingReload = setTimeout(() => void this.settleAndLoad(), 150);
    };
    this.disposables.push(watcher, watcher.onDidChange(onEvent), watcher.onDidCreate(onEvent));
  }

  /** Waits until size and mtime stop changing and the trailer is present, then sends load or reload. */
  private async settleAndLoad(): Promise<void> {
    if (!this.ready) return;
    let prev = '';
    for (let i = 0; i < 40; i++) {
      let stat;
      try {
        stat = await fs.stat(this.pdfPath);
      } catch {
        this.post({ type: 'status', kind: 'info', text: 'No PDF yet. Compile to preview.' });
        return;
      }
      // A file that has not been touched for a while is not being written: skip the stability wait on open.
      if (Date.now() - stat.mtimeMs > 2000 && (await pdfLooksComplete(this.pdfPath))) {
        this.send(stat.mtimeMs);
        return;
      }
      const sig = `${stat.size}:${stat.mtimeMs}`;
      if (sig === prev && (await pdfLooksComplete(this.pdfPath))) {
        this.send(stat.mtimeMs);
        return;
      }
      prev = sig;
      await new Promise((r) => setTimeout(r, 80));
    }
    this.registry.event('pdf-never-settled', { pdf: this.pdfPath });
  }

  private send(mtimeMs: number): void {
    const url = this.panel.webview.asWebviewUri(vscode.Uri.file(this.pdfPath)).with({ query: `v=${Math.round(mtimeMs)}` }).toString();
    const version = ++this.version;
    if (!this.loadedOnce) {
      this.loadedOnce = true;
      const restore = this.restore ?? this.registry.lastKnown.get(this.pdfPath);
      const cfg = vscode.workspace.getConfiguration('acadusSpike');
      this.post({
        type: 'load',
        url,
        version,
        fileName: path.basename(this.pdfPath),
        pdfPath: this.pdfPath,
        ...(restore ? { restore } : {}),
        opts: {
          textLayer: process.env['ACADUS_SPIKE_NO_TEXT'] ? false : true,
          resourceBase: this.panel.webview.asWebviewUri(vscode.Uri.joinPath(this.registry.ctx.extensionUri, 'dist', 'webview')).toString() + '/',
          cacheBytes: Number(process.env['ACADUS_SPIKE_CACHE_MB'] ?? 96) * 1024 * 1024,
          hiddenTrimMs: Number(process.env['ACADUS_SPIKE_TRIM_MS'] ?? 30_000),
          followCursor: cfg.get<boolean>('followCursor', false),
        },
      });
    } else {
      this.post({ type: 'reload', url, version });
    }
    this.registry.event('pdf-sent', { version, reload: version > 1 });
  }

  showStatus(kind: 'info' | 'error' | 'clear', text: string, log?: string): void {
    this.post({ type: 'status', kind, text, ...(log ? { log } : {}) });
  }

  // ------------------------------------------------------------ messages from the webview

  private async onMessage(m: WebviewToHost): Promise<void> {
    switch (m.type) {
      case 'ready':
        this.ready = true;
        // A webview that was destroyed while hidden and then recreated asks again: send a full load,
        // the viewer restores page and zoom from getState().
        this.loadedOnce = false;
        this.registry.event('webview-ready', { mode: this.kind });
        void this.settleAndLoad();
        break;
      case 'loaded':
        this.registry.event('webview-loaded', { pages: m.pages, reload: m.reload, times: m.times, version: m.version });
        this.waiters.loaded.splice(0).forEach((w) => w.resolve());
        break;
      case 'inverse':
        await this.inverse(m.page, m.x, m.y);
        break;
      case 'state':
        this.lastHostState = m.state;
        this.registry.lastKnown.set(this.pdfPath, m.state);
        break;
      case 'command':
        void vscode.commands.executeCommand(
          m.command === 'forwardSync' ? 'acadusSpike.forwardSync' : m.command === 'compile' ? 'acadusSpike.compile' : 'acadusSpike.toggleFollowCursor',
        );
        break;
      case 'error':
        this.registry.event('webview-error', { message: m.message });
        break;
      case 'log':
        this.registry.event('webview-log', { message: m.message });
        break;
      case 'shown':
        this.registry.event('webview-shown', { ms: m.ms });
        this.waiters.shown.splice(0).forEach((w) => w.resolve(m.ms));
        break;
      case 'reload-report':
        this.registry.event('reload-report', { ...m.report });
        this.waiters.reload.splice(0).forEach((w) => w.resolve(m.report));
        break;
      case 'bench-result': {
        this.registry.event('bench-result', { name: m.name });
        this.registry.writeResult(`bench-${m.name}`, m.result);
        this.waiters.bench.get(m.name)?.resolve(m.result);
        this.waiters.bench.delete(m.name);
        break;
      }
    }
  }

  private async inverse(page: number, x: number, y: number): Promise<void> {
    const t0 = Date.now();
    const loc = await this.registry.synctex.inverse(page, x, y, this.pdfPath);
    this.registry.event('inverse', { page, x, y, ms: Date.now() - t0, loc });
    if (!loc) {
      void vscode.window.setStatusBarMessage('SyncTeX: no source found at that position', 3000);
      return;
    }
    this.registry.lastInverseAt = Date.now();
    const uri = await this.matchOpenDocument(loc.filePath);
    const existing = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri.toString());
    const pos = new vscode.Position(Math.max(0, loc.line - 1), Math.max(0, loc.column - 1));
    const editor = await vscode.window.showTextDocument(uri, {
      viewColumn: existing?.viewColumn ?? vscode.window.activeTextEditor?.viewColumn ?? vscode.ViewColumn.One,
      selection: new vscode.Range(pos, pos),
      preserveFocus: false,
    });
    editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    flashLine(editor, pos.line);
  }

  /**
   * synctex prints real paths (on macOS /tmp is /private/tmp, and symlinked project folders resolve), while
   * the editor may hold the same file under the path the user opened. Reuse the open document instead of
   * opening a second tab for the same file.
   */
  private async matchOpenDocument(file: string): Promise<vscode.Uri> {
    let real: string;
    try {
      real = await fs.realpath(file);
    } catch {
      return vscode.Uri.file(file);
    }
    for (const d of vscode.workspace.textDocuments) {
      if (d.uri.scheme !== 'file' || !d.fileName.endsWith('.tex')) continue;
      try {
        if ((await fs.realpath(d.uri.fsPath)) === real) return d.uri;
      } catch {
        /* a deleted file */
      }
    }
    return vscode.Uri.file(file);
  }

  // ------------------------------------------------------------ awaitable hooks for the bench runner

  whenLoaded(): Promise<void> {
    return new Promise((resolve) => this.waiters.loaded.push({ resolve }));
  }
  whenShown(): Promise<number> {
    return new Promise((resolve) => this.waiters.shown.push({ resolve }));
  }
  whenReloaded(): Promise<unknown> {
    return new Promise((resolve) => this.waiters.reload.push({ resolve }));
  }
  runBench(name: string, options: BenchOptions): Promise<unknown> {
    return new Promise((resolve) => {
      this.waiters.bench.set(name, { resolve });
      this.post({ type: 'bench', name, options });
    });
  }
  get lastState(): ViewState | undefined {
    return this.lastHostState;
  }

  dispose(): void {
    clearTimeout(this.pendingReload);
    this.registry.sessions.delete(this);
    for (const d of this.disposables.splice(0)) d.dispose();
  }
}

const flashDecoration = vscode.window.createTextEditorDecorationType({
  isWholeLine: true,
  backgroundColor: new vscode.ThemeColor('editor.findMatchHighlightBackground'),
});

/** A short highlight of the line a click landed on, as the plugin does for one second. */
export function flashLine(editor: vscode.TextEditor, line: number): void {
  const range = new vscode.Range(line, 0, line, 0);
  editor.setDecorations(flashDecoration, [range]);
  setTimeout(() => editor.setDecorations(flashDecoration, []), 1000);
}
