import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { GraphicAsset } from '@acadus/tikz-engine';
import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  findTikzPictures,
  hasOwnPreamble,
  MAX_IMAGE_BYTES,
  normalizeEol,
  referencedValues,
  type TikzContext,
  TikzContextServiceKey,
  TikzGraphicsServiceKey,
  type TikzIconService,
  TikzIconServiceKey,
  type TikzImportResult,
  TikzPreviewServiceKey,
} from '@acadus/core';
import type {
  ApplyResult,
  EditorSettings,
  ExportFormat,
  ImportResult,
  OpenState,
  PreviewResult,
  FoundIcon,
  IconStatus,
  TikzProtocol,
} from '@acadus/webview-ui/tikz/protocol';
import type { EventName, EventPayload, PayloadArgs, WithCommon } from '@acadus/webview-ui/protocol';
import { makeNonce } from '../pdf/html';
import { offsetToPosition } from '../platform/EditorDocuments';
import { commandHandler, ViewEndpoint, type WebviewLike } from '../views/messaging';
import { resolveDropped } from './dropped';
import { type DocumentVersions, type Followed, followPicture } from './follow';
import { tikzHtml, type PanelState } from './html';
import { LIBRARY_NAME, missingLibraries, preambleInsertion } from './libraries';
import { serial } from './serial';

type Events = WithCommon<TikzProtocol>;

export type TikzSessionKind = 'panel' | 'custom';

/** What the sessions of one window share. */
export interface TikzHostContext {
  readonly extensionUri: vscode.Uri;
  readonly log: vscode.LogOutputChannel;
  /** Keeps the messages of each session, for the integration tests. */
  readonly record: boolean;
  readonly versions: DocumentVersions;
  readonly sessions: Set<TikzEditorSession>;
  settings(): EditorSettings;
  setSettings(settings: EditorSettings): Promise<void>;
  confirm(title: string, message: string, confirmLabel: string): Promise<boolean>;
}

const CONTEXT_DELAY_MS = 400;
const GRAPHICS_DELAY_MS = 300;
const IMAGE_FILTERS = { Images: ['png', 'jpg', 'jpeg', 'pdf', 'svg'] };
const PREAMBLE_FILE = /\.(tex|sty|cls|tikz)$/i;

/** The document text as the page sees it: with `\n` only. */
const textOf = (document: vscode.TextDocument): string => normalizeEol(document.getText());

/** Everything of the preamble that a compile reads. */
const texInputs = (context: TikzContext): string =>
  [context.preamble, ...context.dependencies.map((d) => d.content)].join('\0');

function normalizedOffset(document: vscode.TextDocument, position: vscode.Position): number {
  return normalizeEol(document.getText(new vscode.Range(new vscode.Position(0, 0), position)))
    .length;
}

function protocolImport(result: TikzImportResult): ImportResult {
  if (!result.ok) return result;
  const { path: written, asset, note } = result.image;
  return { ok: true, image: { path: written, asset, ...(note ? { note } : {}) } };
}

const refusedImport = (reason: string): ImportResult => ({ ok: false, needsRaster: false, reason });

/** One diagram editor: a webview that shows one picture of one `TextDocument`. */
export class TikzEditorSession implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private readonly endpoint: ViewEndpoint<TikzProtocol>;
  private listener: ((message: unknown) => void) | undefined;
  private followed: Followed;
  private context: TikzContext | undefined;
  private contextTimer: ReturnType<typeof setTimeout> | undefined;
  private graphicsTimer: ReturnType<typeof setTimeout> | undefined;
  /** Image names the page asked for, with the revision it has. */
  private readonly graphics = new Map<string, string>();
  private pictureOwnPreamble = false;
  /** The `\acadusvalue` ids of the context the page has. */
  private valueIds = '';
  private opened = false;
  /** Edits, undo and redo take turns, so an undo takes back the edit sent before it. */
  private readonly turn = serial();
  private disposed = false;
  private document: vscode.TextDocument;
  /** For the integration tests. */
  readonly sent: { name: string; payload: unknown }[] = [];
  readonly problems: string[] = [];
  readyCount = 0;

  constructor(
    private readonly ctx: TikzHostContext,
    private readonly workspace: AcadusWorkspace,
    readonly panel: vscode.WebviewPanel,
    document: vscode.TextDocument,
    figureIndex: number,
    readonly kind: TikzSessionKind,
  ) {
    this.document = document;
    const starts = this.pictureStarts(document);
    const index = Math.max(0, Math.min(figureIndex, starts.length - 1));
    this.followed = { index, anchor: starts[index] ?? 0 };
    ctx.sessions.add(this);

    const webview = panel.webview;
    const media = vscode.Uri.joinPath(ctx.extensionUri, 'media', 'webview', 'tikz');
    webview.options = { enableScripts: true, localResourceRoots: [media] };

    const channel: WebviewLike = {
      postMessage: (message) => webview.postMessage(message),
      onDidReceiveMessage: (listener) => {
        this.listener = listener;
        return webview.onDidReceiveMessage(listener);
      },
    };
    this.endpoint = new ViewEndpoint<TikzProtocol>(channel, {
      requests: {
        applyChange: (p) => this.turn(() => this.applyChange(p)),
        loadGraphics: ({ names }) => this.loadGraphics(names),
        importImage: (p) => this.importImage(p.name, p.dataBase64),
        pickImages: () => this.pickImages(),
        importUris: ({ uris }) => this.importUris(uris),
        renderPreview: () => this.renderPreview(),
        addLibraries: ({ libraries }) => this.addLibraries(libraries),
        iconStatus: () => this.icons.status(),
        searchIcons: ({ query }) => this.searchIcons(query),
        setOnlineIcons: ({ online }) => this.setOnlineIcons(online),
        changeIconPack: ({ id, installed }) => this.changeIconPack(id, installed),
        exportPicture: ({ format }) => this.exportPicture(format),
        command: commandHandler((id, args) => vscode.commands.executeCommand(id, ...args)),
      },
      notifications: {
        ready: () => {
          this.readyCount++;
          void this.sendOpen();
        },
        selection: ({ ranges }) => this.selectInSource(ranges),
        openSource: ({ range }) => void this.openSource(range),
        figure: ({ index }) => this.showFigure(index),
        undo: () => void this.turn(() => this.history('undo')),
        redo: () => void this.turn(() => this.history('redo')),
        setSettings: (settings) => void ctx.setSettings(settings),
        error: ({ message }) => {
          this.problems.push(message);
          ctx.log.warn(`TikZ editor: ${message}`);
        },
      },
      log: ctx.log,
    });

    webview.html = tikzHtml({
      cspSource: webview.cspSource,
      assetBase: webview.asWebviewUri(media).toString().replace(/\/$/, ''),
      nonce: makeNonce(),
      title: path.basename(document.uri.fsPath),
      language: vscode.env.language,
      state: this.panelState(),
    });
    this.watch();
  }

  get uri(): vscode.Uri {
    return this.document.uri;
  }

  get figureIndex(): number {
    return this.followed.index;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    clearTimeout(this.contextTimer);
    clearTimeout(this.graphicsTimer);
    this.ctx.sessions.delete(this);
    this.endpoint.dispose();
    for (const d of this.disposables.splice(0)) d.dispose();
  }

  settingsChanged(settings: EditorSettings): void {
    if (this.opened) this.emit('settings', settings);
  }

  /** A message as the page would send it. For the integration tests. */
  receive(message: unknown): void {
    this.listener?.(message);
  }

  /** Show another picture of the document. */
  show(index: number): void {
    this.showFigure(index);
    void this.sendOpen();
  }

  private emit<K extends EventName<Events>>(
    name: K,
    ...payload: PayloadArgs<EventPayload<Events, K>>
  ): void {
    if (this.disposed) return;
    if (this.ctx.record) {
      this.sent.push({ name, payload: payload[0] });
      if (this.sent.length > 100) this.sent.shift();
    }
    void this.endpoint.emit(name, ...payload);
  }

  // ------------------------------------------------------------ the document

  /** The document, opened again when the editor closed it meanwhile. */
  private async current(): Promise<vscode.TextDocument> {
    if (this.document.isClosed)
      this.document = await vscode.workspace.openTextDocument(this.document.uri);
    return this.document;
  }

  private version(document: vscode.TextDocument): number {
    return this.ctx.versions.of(document.uri.toString(), textOf(document));
  }

  private pictureStarts(document: vscode.TextDocument): number[] {
    return findTikzPictures(document.getText()).map((picture) => picture.from);
  }

  private panelState(): PanelState {
    return { uri: this.document.uri.toString(), figureIndex: this.followed.index };
  }

  private postPanelState(): void {
    void this.panel.webview.postMessage({
      type: 'acadus-panel-state',
      state: this.panelState(),
    });
  }

  private showFigure(index: number): void {
    const starts = this.pictureStarts(this.document);
    if (!Number.isInteger(index) || index < 0 || index >= starts.length) return;
    this.followed = { index, anchor: starts[index] ?? 0 };
    this.postPanelState();
  }

  private async loadContext(): Promise<TikzContext> {
    const document = await this.current();
    const source = textOf(document);
    this.pictureOwnPreamble = hasOwnPreamble(source);
    this.valueIds = referencedValues(source).join();
    this.context = await this.workspace
      .get(TikzContextServiceKey)
      .contextFor(document.uri.fsPath, source);
    return this.context;
  }

  private async isEditable(document: vscode.TextDocument): Promise<boolean> {
    if (vscode.workspace.fs.isWritableFileSystem(document.uri.scheme) === false) return false;
    if (document.uri.scheme !== 'file') return true;
    // A file without a write bit, also for a user who could write to it anyway.
    return await stat(document.uri.fsPath).then(
      (info) => (info.mode & 0o222) !== 0,
      () => true,
    );
  }

  private async sendOpen(): Promise<void> {
    try {
      const context = await this.loadContext();
      const document = await this.current();
      const editable = await this.isEditable(document);
      // No `await` from here on: a change in between would be reported before this older text.
      const state: OpenState = {
        source: textOf(document),
        version: this.version(document),
        title: path.basename(document.uri.fsPath),
        figureIndex: this.followed.index,
        context: context.context,
        editable,
        settings: this.ctx.settings(),
        paperWidths: [...context.paperWidths],
        icons: true,
      };
      this.opened = true;
      this.emit('open', state);
    } catch (error) {
      this.fail('The diagram could not be opened', error);
    }
  }

  private fail(what: string, error: unknown): void {
    const message = `${what}: ${error instanceof Error ? error.message : String(error)}`;
    this.ctx.log.error(message);
    this.emit('toast', { level: 'error', message });
  }

  private watch(): void {
    this.disposables.push(
      this.panel.onDidDispose(() => this.dispose()),
      vscode.workspace.onDidChangeTextDocument((e) => this.onTextChange(e)),
      vscode.window.onDidChangeTextEditorSelection((e) => this.onSourceSelection(e)),
      vscode.workspace.onDidRenameFiles((e) => {
        for (const { oldUri, newUri } of e.files) {
          if (oldUri.toString() !== this.document.uri.toString()) continue;
          void vscode.workspace.openTextDocument(newUri).then((document) => {
            this.document = document;
            this.postPanelState();
            void this.sendOpen();
          });
        }
      }),
    );
    const files = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(
        this.workspace.root,
        '**/*.{png,PNG,jpg,JPG,jpeg,JPEG,pdf,PDF,eps,svg,tex,sty,cls,tikz}',
      ),
    );
    const onFile = (uri: vscode.Uri): void => {
      if (uri.toString() === this.document.uri.toString()) return;
      if (PREAMBLE_FILE.test(uri.path)) this.scheduleContext();
      else this.scheduleGraphics();
    };
    this.disposables.push(
      files,
      files.onDidChange(onFile),
      files.onDidCreate(onFile),
      files.onDidDelete(onFile),
    );
  }

  private onTextChange(event: vscode.TextDocumentChangeEvent): void {
    const changed = event.document.uri.toString();
    if (changed !== this.document.uri.toString()) {
      // Unsaved changes of the preamble count, as they do for the preview.
      if (event.document.uri.scheme === 'file' && PREAMBLE_FILE.test(changed)) {
        if (this.workspace.relativeOf(event.document.uri.fsPath) !== undefined)
          this.scheduleContext();
      }
      return;
    }
    // An event without changes only says that the document was saved or became dirty.
    if (event.contentChanges.length === 0) return;
    this.document = event.document;
    const before = this.followed;
    this.followed = followPicture(before, event.contentChanges, this.pictureStarts(event.document));
    if (!this.opened) return;
    const source = textOf(event.document);
    if (
      hasOwnPreamble(source) !== this.pictureOwnPreamble ||
      referencedValues(source).join() !== this.valueIds
    )
      this.scheduleContext();
    if (this.followed.index !== before.index) {
      // The picture moved to another place in the document, which only `open` can say.
      this.postPanelState();
      void this.sendOpen();
      return;
    }
    this.emit('document', {
      source,
      version: this.version(event.document),
      context: this.context?.context ?? '',
    });
  }

  private scheduleContext(): void {
    clearTimeout(this.contextTimer);
    this.contextTimer = setTimeout(() => void this.refreshContext(), CONTEXT_DELAY_MS);
  }

  private async refreshContext(): Promise<void> {
    if (!this.opened || this.disposed) return;
    const before = this.context;
    try {
      const context = await this.loadContext();
      if (context.context === before?.context && context.rootFile === before.rootFile) {
        // A file that only TeX reads, such as a class or style of a document with its own preamble.
        if (before && texInputs(context) !== texInputs(before))
          this.emit('graphicsChanged', { names: [] });
        return;
      }
      const document = await this.current();
      this.emit('document', {
        source: textOf(document),
        version: this.version(document),
        context: context.context,
      });
      this.scheduleGraphics();
    } catch (error) {
      this.ctx.log.warn(`TikZ editor: the preamble could not be read: ${String(error)}`);
    }
  }

  private async applyChange(params: {
    baseVersion: number;
    range: { from: number; to: number };
    text: string;
    label: string;
  }): Promise<ApplyResult> {
    const { baseVersion, range, text } = params;
    const document = await this.current();
    const source = textOf(document);
    if (
      !Number.isInteger(range?.from) ||
      !Number.isInteger(range.to) ||
      range.from < 0 ||
      range.to < range.from ||
      typeof text !== 'string'
    ) {
      return { ok: false, stale: false, reason: 'The editor sent a change that cannot be made.' };
    }
    if (!(await this.isEditable(document)))
      return { ok: false, stale: false, reason: 'This file is read only.' };
    // The check and the edit have no `await` between them, so no other change can slip in.
    if (baseVersion !== this.version(document) || range.to > source.length) {
      this.emit('document', {
        source,
        version: this.version(document),
        context: this.context?.context ?? '',
      });
      return { ok: false, stale: true, reason: 'The document changed meanwhile.' };
    }
    const at = (offset: number): vscode.Position => {
      const { line, character } = offsetToPosition(source, offset);
      return new vscode.Position(line, character);
    };
    const edit = new vscode.WorkspaceEdit();
    // The editor writes the line endings of the document.
    edit.replace(document.uri, new vscode.Range(at(range.from), at(range.to)), text);
    if (!(await vscode.workspace.applyEdit(edit))) {
      return { ok: false, stale: false, reason: 'The editor did not accept the change.' };
    }
    return { ok: true, version: this.version(await this.current()) };
  }

  /** Undo and redo of VS Code on this document. */
  private async history(command: 'undo' | 'redo'): Promise<void> {
    if (this.kind === 'custom') {
      // The editor's own undo acts on the document of the active custom editor.
      await vscode.commands.executeCommand(command);
      return;
    }
    // VS Code undoes what has the focus, so the source takes it for a moment.
    const document = await this.current();
    const visible = vscode.window.visibleTextEditors.find(
      (e) => e.document.uri.toString() === document.uri.toString(),
    );
    const column = this.panel.viewColumn ?? vscode.ViewColumn.Two;
    await vscode.window.showTextDocument(document, {
      viewColumn:
        visible?.viewColumn ??
        (column === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One),
      preserveFocus: false,
    });
    await vscode.commands.executeCommand(command);
    this.panel.reveal(this.panel.viewColumn, false);
  }

  // ------------------------------------------------------------ selection

  private selectInSource(ranges: readonly { from: number; to: number }[]): void {
    const editor = vscode.window.visibleTextEditors.find(
      (e) => e.document.uri.toString() === this.document.uri.toString(),
    );
    if (!editor || ranges.length === 0) return;
    const at = (offset: number): vscode.Position => {
      const { line, character } = offsetToPosition(textOf(editor.document), offset);
      return editor.document.validatePosition(new vscode.Position(line, character));
    };
    editor.selections = ranges.map((r) => new vscode.Selection(at(r.from), at(r.to)));
    editor.revealRange(
      editor.selections[0] as vscode.Selection,
      vscode.TextEditorRevealType.InCenterIfOutsideViewport,
    );
  }

  private onSourceSelection(event: vscode.TextEditorSelectionChangeEvent): void {
    const { textEditor, selections, kind } = event;
    // Without a kind the selection was set by a program or moved by an edit, among them ours.
    if (!this.opened || kind === undefined || textEditor !== vscode.window.activeTextEditor) return;
    if (textEditor.document.uri.toString() !== this.document.uri.toString()) return;
    const selection = selections[0];
    if (!selection) return;
    const source = textEditor.document.getText();
    const picture = findTikzPictures(source)[this.followed.index];
    const offset = textEditor.document.offsetAt(selection.start);
    if (!picture || offset < picture.from || offset > picture.to) return;
    this.emit('sourceSelection', {
      range: {
        from: normalizedOffset(textEditor.document, selection.start),
        to: normalizedOffset(textEditor.document, selection.end),
      },
    });
  }

  private async openSource(range?: { from: number; to: number }): Promise<void> {
    const document = await this.current();
    const visible = vscode.window.visibleTextEditors.find(
      (e) => e.document.uri.toString() === document.uri.toString(),
    );
    const editor = await vscode.window.showTextDocument(document, {
      viewColumn: visible?.viewColumn ?? vscode.ViewColumn.One,
    });
    const source = textOf(document);
    const position = (offset: number): vscode.Position => {
      const { line, character } = offsetToPosition(source, offset);
      return document.validatePosition(new vscode.Position(line, character));
    };
    const picture = findTikzPictures(source)[this.followed.index];
    const target = range ?? (picture ? { from: picture.from, to: picture.from } : undefined);
    if (!target) return;
    editor.selection = new vscode.Selection(position(target.from), position(target.to));
    editor.revealRange(editor.selection, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }

  // ------------------------------------------------------------ images

  private async loadGraphics(names: string[]): Promise<Record<string, GraphicAsset>> {
    const document = await this.current();
    const wanted = Array.isArray(names) ? names.filter((n) => typeof n === 'string') : [];
    const assets = await this.workspace
      .get(TikzGraphicsServiceKey)
      .load(document.uri.fsPath, wanted.slice(0, 200), { source: textOf(document) });
    for (const [name, asset] of Object.entries(assets)) {
      this.graphics.set(name, asset.status === 'resolved' ? asset.revision : asset.status);
    }
    return assets;
  }

  private scheduleGraphics(): void {
    if (this.graphics.size === 0) return;
    clearTimeout(this.graphicsTimer);
    this.graphicsTimer = setTimeout(() => void this.refreshGraphics(), GRAPHICS_DELAY_MS);
  }

  /** Tells the page which of its images are different now. */
  private async refreshGraphics(): Promise<void> {
    if (this.disposed) return;
    const before = new Map(this.graphics);
    await this.loadGraphics([...before.keys()]);
    const names = [...before.keys()].filter((name) => before.get(name) !== this.graphics.get(name));
    if (names.length > 0) this.emit('graphicsChanged', { names });
  }

  private async importBytes(name: string, data: Uint8Array): Promise<ImportResult> {
    const document = await this.current();
    try {
      const result = await this.workspace
        .get(TikzGraphicsServiceKey)
        .importImage(document.uri.fsPath, { name, data }, { source: textOf(document) });
      return protocolImport(result);
    } catch (error) {
      return refusedImport(
        `The image could not be added: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async importImage(name: string, dataBase64: string): Promise<ImportResult> {
    if (typeof name !== 'string' || typeof dataBase64 !== 'string')
      return refusedImport('The editor sent no image.');
    // Four characters carry three bytes: refuse a huge message before decoding it.
    if (dataBase64.length > (MAX_IMAGE_BYTES * 4) / 3 + 4) {
      return refusedImport(
        `The image is too large. Images up to ${MAX_IMAGE_BYTES / (1024 * 1024)} MB can be used.`,
      );
    }
    return await this.importBytes(name, Buffer.from(dataBase64, 'base64'));
  }

  private get icons(): TikzIconService {
    return this.workspace.get(TikzIconServiceKey);
  }

  private async searchIcons(query: string): Promise<{ icons: FoundIcon[]; problem?: string }> {
    const { icons, problem } = await this.icons.search(String(query).slice(0, 200), {
      online: await this.icons.isOnline(),
    });
    return { icons, ...(problem === undefined ? {} : { problem }) };
  }

  private async setOnlineIcons(online: boolean): Promise<IconStatus> {
    await this.icons.setOnline(online === true);
    return await this.icons.status();
  }

  private async changeIconPack(id: string, installed: boolean): Promise<IconStatus> {
    if (installed) await this.icons.install(String(id));
    else await this.icons.remove(String(id));
    return await this.icons.status();
  }

  private async pickImages(): Promise<ImportResult[]> {
    const picked = await vscode.window.showOpenDialog({
      canSelectMany: true,
      filters: IMAGE_FILTERS,
      openLabel: 'Add to diagram',
      defaultUri: vscode.Uri.file(path.dirname(this.document.uri.fsPath)),
    });
    return await this.importFiles(picked ?? []);
  }

  /** Images dragged from the Explorer. Only files of the folders of this window are read. */
  private async importUris(uris: string[]): Promise<ImportResult[]> {
    if (!Array.isArray(uris)) return [];
    const folders = (vscode.workspace.workspaceFolders ?? [])
      .filter((folder) => folder.uri.scheme === 'file')
      .map((folder) => folder.uri.fsPath);
    const results: ImportResult[] = [];
    const files: vscode.Uri[] = [];
    for (const text of uris.slice(0, 20)) {
      const dropped = await resolveDropped(String(text), folders, !!vscode.env.remoteName);
      if (dropped.ok) files.push(vscode.Uri.file(dropped.file));
      else results.push(refusedImport(dropped.reason));
    }
    return [...results, ...(await this.importFiles(files))];
  }

  private async importFiles(uris: readonly vscode.Uri[]): Promise<ImportResult[]> {
    const results: ImportResult[] = [];
    for (const uri of uris) {
      const name = path.posix.basename(uri.path);
      try {
        const stat = await vscode.workspace.fs.stat(uri);
        if (stat.size > MAX_IMAGE_BYTES) {
          results.push(
            refusedImport(`${name} is larger than ${MAX_IMAGE_BYTES / (1024 * 1024)} MB.`),
          );
          continue;
        }
        const result = await this.importBytes(name, await vscode.workspace.fs.readFile(uri));
        results.push(
          !result.ok && result.needsRaster
            ? refusedImport(
                `No program here converts ${name} to PDF (rsvg-convert, inkscape or cairosvg). Drag it from the file manager onto the canvas to add it as a PNG.`,
              )
            : result,
        );
      } catch (error) {
        results.push(
          refusedImport(
            `${name} could not be read: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      }
    }
    return results;
  }

  // ------------------------------------------------------------ TeX

  private async renderPreview(): Promise<PreviewResult> {
    const document = await this.current();
    const source = textOf(document);
    const version = this.version(document);
    const result = await this.workspace
      .get(TikzPreviewServiceKey)
      .preview({ file: document.uri.fsPath, source, figureIndex: this.followed.index });
    return { ...result, version };
  }

  private async exportPicture(format: ExportFormat): Promise<boolean> {
    if (!['pdf', 'svg', 'png', 'tex'].includes(format)) return false;
    const document = await this.current();
    const stem = path.basename(document.uri.fsPath).replace(/\.[^.]+$/, '');
    const number = this.followed.index === 0 ? '' : `-${this.followed.index + 1}`;
    // Never suggest the name of the source itself.
    const suffix = format === 'tex' ? '-standalone' : '';
    const target = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(
        path.join(path.dirname(document.uri.fsPath), `${stem}${number}${suffix}.${format}`),
      ),
      filters: { [format.toUpperCase()]: [format] },
      title: 'Export diagram',
    });
    if (!target) return false;
    if (target.toString() === document.uri.toString()) {
      void vscode.window.showErrorMessage('Choose another file: this one holds the diagram.');
      return false;
    }
    const result = await this.workspace
      .get(TikzPreviewServiceKey)
      .export(
        { file: document.uri.fsPath, source: textOf(document), figureIndex: this.followed.index },
        format,
      );
    if (!result.ok) {
      const problem = result.problems[0]?.message ?? 'TeX did not finish.';
      void vscode.window.showErrorMessage(`The diagram could not be exported. ${problem}`);
      return false;
    }
    await vscode.workspace.fs.writeFile(target, result.data);
    return true;
  }

  /** Adds `\usetikzlibrary` where the preamble is, after asking. */
  private async addLibraries(libraries: string[]): Promise<boolean> {
    if (!Array.isArray(libraries) || !libraries.every((n) => LIBRARY_NAME.test(n))) return false;
    const context = await this.loadContext();
    const names = missingLibraries(context.inlined, libraries);
    if (names.length === 0) return true;
    const file = context.ownPreamble ? undefined : context.rootFile;
    const target = file
      ? await vscode.workspace.openTextDocument(vscode.Uri.file(file))
      : await this.current();
    const line = `\\usetikzlibrary{${names.join(',')}}`;
    const yes = await this.ctx.confirm(
      'Add TikZ libraries',
      `Add ${line} to ${path.basename(target.uri.fsPath)}?`,
      'Add',
    );
    if (!yes) return false;
    const source = textOf(target);
    const insertion = preambleInsertion(source, line);
    const { line: row, character } = offsetToPosition(source, insertion.offset);
    const edit = new vscode.WorkspaceEdit();
    edit.insert(target.uri, new vscode.Position(row, character), insertion.text);
    return await vscode.workspace.applyEdit(edit);
  }
}
