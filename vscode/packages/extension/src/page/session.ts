import { stat } from 'node:fs/promises';
import path from 'node:path';
import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  MAX_IMAGE_BYTES,
  normalizeEol,
  TikzGraphicsServiceKey,
  type TikzImportResult,
} from '@acadus/core';
import type {
  EventName,
  EventPayload,
  PayloadArgs,
  ProtocolSpec,
  WithCommon,
} from '@acadus/webview-ui/protocol';
import { offsetToPosition } from '../platform/EditorDocuments';
import { type EndpointOptions, ViewEndpoint, type WebviewLike } from '../views/messaging';
import { resolveDropped } from './dropped';
import { serial } from './serial';
import type { DocumentVersions } from './versions';

/** `custom`: the editor of the file. `panel`: beside its source. */
export type PageKind = 'panel' | 'custom';

/** What the sessions of one kind of page share in a window. */
export interface PageHost {
  readonly extensionUri: vscode.Uri;
  readonly log: vscode.LogOutputChannel;
  /** Keeps the messages of each session, for the integration tests. */
  readonly record: boolean;
  readonly versions: DocumentVersions;
}

export interface Span {
  readonly from: number;
  readonly to: number;
}

export interface Replacement {
  readonly range: Span;
  readonly text: string;
}

export type Applied = { ok: true; version: number } | { ok: false; stale: boolean; reason: string };

/** The endpoint for an event whose name is not known to be in the protocol of the page. */
interface LooseEndpoint {
  emit(name: string, payload: unknown): Promise<boolean>;
}

const IMAGE_FILTERS = { Images: ['png', 'jpg', 'jpeg', 'pdf', 'svg'] };
const MAX_DROPPED = 20;
const RELOAD_WAIT_MS = 2000;

/** The document text as a page sees it: with `\n` only. */
export const textOf = (document: vscode.TextDocument): string => normalizeEol(document.getText());

const refused = (reason: string): TikzImportResult => ({ ok: false, needsRaster: false, reason });

export const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function normalizedOffset(document: vscode.TextDocument, position: vscode.Position): number {
  return normalizeEol(document.getText(new vscode.Range(new vscode.Position(0, 0), position)))
    .length;
}

/** Whether `value` is a range of offsets. Everything from a page is untrusted. */
export function isSpan(value: unknown): value is Span {
  const { from, to } = (value ?? {}) as Partial<Span>;
  return Number.isInteger(from) && Number.isInteger(to) && from! >= 0 && to! >= from!;
}

/**
 * The host of a page that edits one `TextDocument`. The document is the only truth: the page gets it in events and
 * changes it with requests that name the version they are based on. What the page is about is in the subclass.
 */
export abstract class DocumentPageSession<P extends ProtocolSpec> implements vscode.Disposable {
  protected readonly disposables: vscode.Disposable[] = [];
  private endpoint: ViewEndpoint<P> | undefined;
  private listener: ((message: unknown) => void) | undefined;
  /** The page has the document, so changes are told to it. */
  protected opened = false;
  /** Edits, undo and redo take turns, so an undo takes back the edit sent before it. */
  protected readonly turn = serial();
  protected disposed = false;
  /** What is on disk and will not become the text of the document, such as a file the editor reads differently. */
  private otherOnDisk: string | undefined;
  /** For the integration tests. */
  readonly sent: { name: string; payload: unknown }[] = [];
  readonly problems: string[] = [];
  readyCount = 0;

  constructor(
    /** For the log, for example `TikZ editor`. */
    private readonly name: string,
    private readonly host: PageHost,
    protected readonly workspace: AcadusWorkspace,
    readonly panel: vscode.WebviewPanel,
    protected document: vscode.TextDocument,
    readonly kind: PageKind,
  ) {}

  get uri(): vscode.Uri {
    return this.document.uri;
  }

  // ------------------------------------------------------------ what the subclass says

  /** Sends the page everything it starts with. */
  protected abstract sendOpen(): Promise<void>;
  /** Tells the page about the document. */
  protected abstract emitDocument(document: vscode.TextDocument): void;
  /** The document changed. `opened` may still be false. */
  protected abstract documentChanged(event: vscode.TextDocumentChangeEvent): void;
  /** Another open file of the project was edited and is not saved. */
  protected abstract otherDocumentChanged(document: vscode.TextDocument): void;
  /** A file of the project that `watch` names changed on disk, the document excepted. */
  protected abstract fileChanged(uri: vscode.Uri): void;
  /** What the page keeps to open the same thing again after a window reload. */
  protected abstract panelState(): object;
  /** Whether the page wants to know that the cursor is at `offset` of the text as the editor has it. */
  protected showsOffset(_source: string, _offset: number): boolean {
    return true;
  }

  // ------------------------------------------------------------ messages

  /** Loads the page. The last step of the subclass's constructor. */
  protected start(
    media: vscode.Uri,
    options: Omit<EndpointOptions<P>, 'log'>,
    html: (assetBase: string) => string,
    files: string,
    otherRoots: vscode.Uri[] = [],
  ): void {
    const { webview } = this.panel;
    webview.options = { enableScripts: true, localResourceRoots: [media, ...otherRoots] };
    const channel: WebviewLike = {
      postMessage: (message) => webview.postMessage(message),
      onDidReceiveMessage: (listener) => {
        this.listener = listener;
        return webview.onDidReceiveMessage(listener);
      },
    };
    this.endpoint = new ViewEndpoint<P>(channel, { ...options, log: this.host.log });
    webview.html = html(webview.asWebviewUri(media).toString().replace(/\/$/, ''));
    this.watch(files);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.endpoint?.dispose();
    for (const d of this.disposables.splice(0)) d.dispose();
  }

  /** A message as the page would send it. For the integration tests. */
  receive(message: unknown): void {
    this.listener?.(message);
  }

  protected emit<K extends EventName<WithCommon<P>>>(
    name: K,
    ...payload: PayloadArgs<EventPayload<WithCommon<P>, K>>
  ): void {
    this.post(name, payload[0]);
  }

  /** `emit` for the events that every page has, which this class cannot look up in `P`. */
  private post(name: string, payload: unknown): void {
    if (this.disposed) return;
    if (this.host.record) {
      this.sent.push({ name, payload });
      if (this.sent.length > 100) this.sent.shift();
    }
    void (this.endpoint as LooseEndpoint | undefined)?.emit(name, payload);
  }

  /** A short message in the page. */
  protected toast(level: 'info' | 'error', message: string): void {
    this.post('toast', { level, message });
  }

  protected fail(what: string, error: unknown): void {
    const message = `${what}: ${describeError(error)}`;
    this.host.log.error(message);
    this.toast('error', message);
  }

  protected ready(): void {
    this.readyCount++;
    void this.sendOpen();
  }

  protected pageError(message: unknown): void {
    const text = String(message).slice(0, 2000);
    this.problems.push(text);
    this.host.log.warn(`${this.name}: ${text}`);
  }

  protected postPanelState(): void {
    void this.panel.webview.postMessage({ type: 'acadus-panel-state', state: this.panelState() });
  }

  // ------------------------------------------------------------ the document

  /** The document, opened again when the editor closed it meanwhile. */
  protected async current(): Promise<vscode.TextDocument> {
    if (this.document.isClosed)
      this.document = await vscode.workspace.openTextDocument(this.document.uri);
    return this.document;
  }

  protected version(document: vscode.TextDocument): number {
    return this.host.versions.of(document.uri.toString(), textOf(document));
  }

  protected async isEditable(document: vscode.TextDocument): Promise<boolean> {
    if (vscode.workspace.fs.isWritableFileSystem(document.uri.scheme) === false) return false;
    if (document.uri.scheme !== 'file') return true;
    // A file without a write bit, also for a user who could write to it anyway.
    return await stat(document.uri.fsPath).then(
      (info) => (info.mode & 0o222) !== 0,
      () => true,
    );
  }

  /**
   * An agent or another program may have written the file a moment ago, and the editor reads it a little later. A
   * change made before that would leave two versions of the file, so it waits for the editor.
   */
  private async caughtUp(document: vscode.TextDocument): Promise<void> {
    if (document.isDirty || document.uri.scheme !== 'file') return;
    let onDisk: string;
    try {
      const data = await vscode.workspace.fs.readFile(document.uri);
      const read = await vscode.workspace.decode(data, { uri: document.uri });
      onDisk = normalizeEol(read.replace(/^\uFEFF/, ''));
    } catch {
      return;
    }
    const differs = (): boolean => !document.isDirty && textOf(document) !== onDisk;
    if (!differs() || onDisk === this.otherOnDisk) return;
    await new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        listening.dispose();
        resolve();
      };
      const listening = vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.document === document && !differs()) done();
      });
      const timer = setTimeout(done, RELOAD_WAIT_MS);
    });
    if (differs()) this.otherOnDisk = onDisk;
  }

  /** Replaces ranges of the version `baseVersion` as one undo step. */
  protected async applyReplacements(
    baseVersion: unknown,
    changes: readonly Replacement[],
  ): Promise<Applied> {
    if (!changes.every(({ range, text }) => isSpan(range) && typeof text === 'string'))
      return { ok: false, stale: false, reason: 'The editor sent a change that cannot be made.' };
    const sorted = [...changes].sort(
      (a, b) => a.range.from - b.range.from || a.range.to - b.range.to,
    );
    if (sorted.some((change, i) => i > 0 && sorted[i - 1]!.range.to > change.range.from))
      return { ok: false, stale: false, reason: 'The editor sent changes that overlap.' };
    if (!(await this.isEditable(await this.current())))
      return { ok: false, stale: false, reason: 'This file is read only.' };
    await this.caughtUp(await this.current());
    const document = await this.current();
    // The check and the edit have no `await` between them, so no other change can slip in.
    const source = textOf(document);
    if (baseVersion !== this.version(document) || (sorted.at(-1)?.range.to ?? 0) > source.length) {
      this.emitDocument(document);
      return { ok: false, stale: true, reason: 'The document changed meanwhile.' };
    }
    if (sorted.length > 0) {
      const at = (offset: number): vscode.Position => {
        const { line, character } = offsetToPosition(source, offset);
        return new vscode.Position(line, character);
      };
      const edit = new vscode.WorkspaceEdit();
      // The editor writes the line endings of the document.
      for (const { range, text } of sorted)
        edit.replace(document.uri, new vscode.Range(at(range.from), at(range.to)), text);
      if (!(await vscode.workspace.applyEdit(edit)))
        return { ok: false, stale: false, reason: 'The editor did not accept the change.' };
    }
    return { ok: true, version: this.version(await this.current()) };
  }

  /** Undo and redo of VS Code on this document. */
  protected async history(command: 'undo' | 'redo'): Promise<void> {
    if (this.kind === 'custom') {
      // The editor's own undo acts on the document of the active custom editor.
      await vscode.commands.executeCommand(command);
      return;
    }
    // VS Code undoes what has the focus, so the source takes it for a moment.
    const document = await this.current();
    const column = this.panel.viewColumn ?? vscode.ViewColumn.Two;
    await vscode.window.showTextDocument(document, {
      viewColumn:
        this.sourceEditor()?.viewColumn ??
        (column === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One),
      preserveFocus: false,
    });
    await vscode.commands.executeCommand(command);
    this.panel.reveal(this.panel.viewColumn, false);
  }

  // ------------------------------------------------------------ watching

  private watch(pattern: string): void {
    this.disposables.push(
      this.panel.onDidDispose(() => this.dispose()),
      vscode.workspace.onDidChangeTextDocument((e) => this.onTextChange(e)),
      vscode.window.onDidChangeTextEditorSelection((e) => this.onSourceSelection(e)),
      vscode.workspace.onDidRenameFiles((e) => {
        for (const { oldUri, newUri } of e.files) {
          const renamed = this.renamed(oldUri, newUri);
          if (!renamed) continue;
          void vscode.workspace.openTextDocument(renamed).then(
            (document) => {
              this.document = document;
              this.postPanelState();
              if (this.opened) void this.sendOpen();
            },
            (error: unknown) => this.fail('The renamed file could not be opened', error),
          );
        }
      }),
    );
    const files = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(this.workspace.root, pattern),
    );
    const onFile = (uri: vscode.Uri): void => {
      if (uri.toString() !== this.document.uri.toString()) this.fileChanged(uri);
    };
    this.disposables.push(
      files,
      files.onDidChange(onFile),
      files.onDidCreate(onFile),
      files.onDidDelete(onFile),
    );
  }

  /** Where the document is after `from`, the file or a folder around it, became `to`. */
  private renamed(from: vscode.Uri, to: vscode.Uri): vscode.Uri | undefined {
    const own = this.document.uri;
    if (from.toString() === own.toString()) return to;
    if (from.scheme !== own.scheme || !own.path.startsWith(`${from.path}/`)) return undefined;
    return own.with({ path: to.path + own.path.slice(from.path.length) });
  }

  private onTextChange(event: vscode.TextDocumentChangeEvent): void {
    if (event.document.uri.toString() !== this.document.uri.toString()) {
      if (
        event.document.uri.scheme === 'file' &&
        event.contentChanges.length > 0 &&
        this.workspace.relativeOf(event.document.uri.fsPath) !== undefined
      )
        this.otherDocumentChanged(event.document);
      return;
    }
    // An event without changes only says that the document was saved or became dirty.
    if (event.contentChanges.length === 0) return;
    this.document = event.document;
    this.documentChanged(event);
  }

  // ------------------------------------------------------------ the source editor

  protected sourceEditor(): vscode.TextEditor | undefined {
    return vscode.window.visibleTextEditors.find(
      (e) => e.document.uri.toString() === this.document.uri.toString(),
    );
  }

  protected selectInSource(ranges: unknown): void {
    const editor = this.sourceEditor();
    const spans = Array.isArray(ranges) ? ranges.filter(isSpan).slice(0, 200) : [];
    if (!editor || spans.length === 0) return;
    const source = textOf(editor.document);
    const at = (offset: number): vscode.Position => {
      const { line, character } = offsetToPosition(source, offset);
      return editor.document.validatePosition(new vscode.Position(line, character));
    };
    editor.selections = spans.map((r) => new vscode.Selection(at(r.from), at(r.to)));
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
    const { document } = textEditor;
    if (!this.showsOffset(document.getText(), document.offsetAt(selection.start))) return;
    this.post('sourceSelection', {
      range: {
        from: normalizedOffset(document, selection.start),
        to: normalizedOffset(document, selection.end),
      },
    });
  }

  /** Shows the source with `range` selected, or as it is without one. */
  protected async revealSource(
    range: Span | undefined,
    otherwise: vscode.ViewColumn = vscode.ViewColumn.One,
  ): Promise<void> {
    const document = await this.current();
    const editor = await vscode.window.showTextDocument(document, {
      viewColumn: this.sourceEditor()?.viewColumn ?? otherwise,
    });
    if (!range) return;
    const source = textOf(document);
    const position = (offset: number): vscode.Position => {
      const { line, character } = offsetToPosition(source, offset);
      return document.validatePosition(new vscode.Position(line, character));
    };
    editor.selection = new vscode.Selection(position(range.from), position(range.to));
    editor.revealRange(editor.selection, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }

  // ------------------------------------------------------------ images

  private async importBytes(name: string, data: Uint8Array): Promise<TikzImportResult> {
    const document = await this.current();
    try {
      return await this.workspace
        .get(TikzGraphicsServiceKey)
        .importImage(document.uri.fsPath, { name, data }, { source: textOf(document) });
    } catch (error) {
      return refused(`The image could not be added: ${describeError(error)}`);
    }
  }

  /** An image that the page holds. */
  protected async importImage(name: unknown, dataBase64: unknown): Promise<TikzImportResult> {
    if (typeof name !== 'string' || typeof dataBase64 !== 'string')
      return refused('The editor sent no image.');
    // Four characters carry three bytes: refuse a huge message before decoding it.
    if (dataBase64.length > (MAX_IMAGE_BYTES * 4) / 3 + 4) {
      return refused(
        `The image is too large. Images up to ${MAX_IMAGE_BYTES / (1024 * 1024)} MB can be used.`,
      );
    }
    return await this.importBytes(name, Buffer.from(dataBase64, 'base64'));
  }

  protected async pickImages(openLabel: string): Promise<TikzImportResult[]> {
    const picked = await vscode.window.showOpenDialog({
      canSelectMany: true,
      filters: IMAGE_FILTERS,
      openLabel,
      defaultUri: vscode.Uri.file(path.dirname(this.document.uri.fsPath)),
    });
    return await this.importFiles(picked ?? []);
  }

  /** Images dragged from the Explorer. Only files of the folders of this window are read. */
  protected async importUris(uris: unknown): Promise<TikzImportResult[]> {
    if (!Array.isArray(uris)) return [];
    const folders = (vscode.workspace.workspaceFolders ?? [])
      .filter((folder) => folder.uri.scheme === 'file')
      .map((folder) => folder.uri.fsPath);
    const results: TikzImportResult[] = [];
    const files: vscode.Uri[] = [];
    for (const text of uris.slice(0, MAX_DROPPED)) {
      const dropped = await resolveDropped(String(text), folders, !!vscode.env.remoteName);
      if (dropped.ok) files.push(vscode.Uri.file(dropped.file));
      else results.push(refused(dropped.reason));
    }
    return [...results, ...(await this.importFiles(files))];
  }

  private async importFiles(uris: readonly vscode.Uri[]): Promise<TikzImportResult[]> {
    const results: TikzImportResult[] = [];
    for (const uri of uris) {
      const name = path.posix.basename(uri.path);
      try {
        const { size } = await vscode.workspace.fs.stat(uri);
        if (size > MAX_IMAGE_BYTES) {
          results.push(refused(`${name} is larger than ${MAX_IMAGE_BYTES / (1024 * 1024)} MB.`));
          continue;
        }
        const result = await this.importBytes(name, await vscode.workspace.fs.readFile(uri));
        results.push(
          !result.ok && result.needsRaster
            ? refused(
                `No program here converts ${name} to PDF (rsvg-convert, inkscape or cairosvg). Drag it from the file manager onto the canvas to add it as a PNG.`,
              )
            : result,
        );
      } catch (error) {
        results.push(refused(`${name} could not be read: ${describeError(error)}`));
      }
    }
    return results;
  }
}
