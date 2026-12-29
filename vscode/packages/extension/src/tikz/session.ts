import path from 'node:path';
import type { GraphicAsset } from '@acadus/tikz-engine';
import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  findTikzPictures,
  hasOwnPreamble,
  referencedValues,
  type TikzContext,
  TikzContextServiceKey,
  TikzGraphicsServiceKey,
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
  TikzProtocol,
} from '@acadus/webview-ui/tikz/protocol';
import { DocumentPageSession, type PageHost, type PageKind, textOf } from '../page/session';
import { iconRequests } from '../page/icons';
import { makeNonce } from '../pdf/html';
import { offsetToPosition } from '../platform/EditorDocuments';
import { commandHandler } from '../views/messaging';
import { type Followed, followPicture } from './follow';
import { tikzHtml, type PanelState } from './html';
import { LIBRARY_NAME, missingLibraries, preambleInsertion } from './libraries';

/** What the sessions of one window share. */
export interface TikzHostContext extends PageHost {
  readonly sessions: Set<TikzEditorSession>;
  settings(): EditorSettings;
  setSettings(settings: EditorSettings): Promise<void>;
  confirm(title: string, message: string, confirmLabel: string): Promise<boolean>;
}

const CONTEXT_DELAY_MS = 400;
const GRAPHICS_DELAY_MS = 300;
const PREAMBLE_FILE = /\.(tex|sty|cls|tikz)$/i;
const FILES = '**/*.{png,PNG,jpg,JPG,jpeg,JPEG,pdf,PDF,eps,svg,tex,sty,cls,tikz}';

/** Everything of the preamble that a compile reads. */
const texInputs = (context: TikzContext): string =>
  [context.preamble, ...context.dependencies.map((d) => d.content)].join('\0');

function protocolImport(result: TikzImportResult): ImportResult {
  if (!result.ok) return result;
  const { path: written, asset, note } = result.image;
  return { ok: true, image: { path: written, asset, ...(note ? { note } : {}) } };
}

/** One diagram editor: a webview that shows one picture of one `TextDocument`. */
export class TikzEditorSession extends DocumentPageSession<TikzProtocol> {
  private followed: Followed;
  private context: TikzContext | undefined;
  private contextTimer: ReturnType<typeof setTimeout> | undefined;
  private graphicsTimer: ReturnType<typeof setTimeout> | undefined;
  /** Image names the page asked for, with the revision it has. */
  private readonly graphics = new Map<string, string>();
  private pictureOwnPreamble = false;
  /** The `\acadusvalue` ids of the context the page has. */
  private valueIds = '';
  constructor(
    private readonly ctx: TikzHostContext,
    workspace: AcadusWorkspace,
    panel: vscode.WebviewPanel,
    document: vscode.TextDocument,
    figureIndex: number,
    kind: PageKind,
  ) {
    super('TikZ editor', ctx, workspace, panel, document, kind);
    const starts = this.pictureStarts(document);
    const index = Math.max(0, Math.min(figureIndex, starts.length - 1));
    this.followed = { index, anchor: starts[index] ?? 0 };
    ctx.sessions.add(this);

    const media = vscode.Uri.joinPath(ctx.extensionUri, 'media', 'webview', 'tikz');
    this.start(
      media,
      {
        requests: {
          applyChange: (p) => this.turn(() => this.applyChange(p)),
          loadGraphics: ({ names }) => this.loadGraphics(names),
          importImage: async (p) => protocolImport(await this.importImage(p.name, p.dataBase64)),
          pickImages: async () => (await this.pickImages('Add to diagram')).map(protocolImport),
          importUris: async ({ uris }) => (await this.importUris(uris)).map(protocolImport),
          renderPreview: () => this.renderPreview(),
          addLibraries: ({ libraries }) => this.addLibraries(libraries),
          ...iconRequests(workspace),
          exportPicture: ({ format }) => this.exportPicture(format),
          command: commandHandler((id, args) => vscode.commands.executeCommand(id, ...args)),
        },
        notifications: {
          ready: () => this.ready(),
          selection: ({ ranges }) => this.selectInSource(ranges),
          openSource: ({ range }) => void this.openSource(range),
          figure: ({ index }) => this.showFigure(index),
          undo: () => void this.turn(() => this.history('undo')),
          redo: () => void this.turn(() => this.history('redo')),
          setSettings: (settings) => void ctx.setSettings(settings),
          error: ({ message }) => this.pageError(message),
        },
      },
      (assetBase) =>
        tikzHtml({
          cspSource: panel.webview.cspSource,
          assetBase,
          nonce: makeNonce(),
          title: path.basename(document.uri.fsPath),
          language: vscode.env.language,
          state: this.panelState(),
        }),
      FILES,
    );
  }

  get figureIndex(): number {
    return this.followed.index;
  }

  override dispose(): void {
    clearTimeout(this.contextTimer);
    clearTimeout(this.graphicsTimer);
    this.ctx.sessions.delete(this);
    super.dispose();
  }

  settingsChanged(settings: EditorSettings): void {
    if (this.opened) this.emit('settings', settings);
  }

  /** Show another picture of the document. */
  show(index: number): void {
    this.showFigure(index);
    void this.sendOpen();
  }

  private pictureStarts(document: vscode.TextDocument): number[] {
    return findTikzPictures(document.getText()).map((picture) => picture.from);
  }

  protected panelState(): PanelState {
    return { uri: this.document.uri.toString(), figureIndex: this.followed.index };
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

  protected async sendOpen(): Promise<void> {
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

  protected emitDocument(document: vscode.TextDocument): void {
    this.emit('document', {
      source: textOf(document),
      version: this.version(document),
      context: this.context?.context ?? '',
    });
  }

  protected fileChanged(uri: vscode.Uri): void {
    if (PREAMBLE_FILE.test(uri.path)) this.scheduleContext();
    else this.scheduleGraphics();
  }

  protected otherDocumentChanged(document: vscode.TextDocument): void {
    // Unsaved changes of the preamble count, as they do for the preview.
    if (PREAMBLE_FILE.test(document.uri.path)) this.scheduleContext();
  }

  protected documentChanged(event: vscode.TextDocumentChangeEvent): void {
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
    this.emitDocument(event.document);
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
      this.emitDocument(await this.current());
      this.scheduleGraphics();
    } catch (error) {
      this.ctx.log.warn(`TikZ editor: the preamble could not be read: ${String(error)}`);
    }
  }

  private applyChange(params: {
    baseVersion: number;
    range: { from: number; to: number };
    text: string;
  }): Promise<ApplyResult> {
    const { baseVersion, range, text } = params;
    return this.applyReplacements(baseVersion, [{ range, text }]);
  }

  // ------------------------------------------------------------ selection

  protected override showsOffset(source: string, offset: number): boolean {
    const picture = findTikzPictures(source)[this.followed.index];
    return !!picture && offset >= picture.from && offset <= picture.to;
  }

  private async openSource(range?: { from: number; to: number }): Promise<void> {
    const picture = findTikzPictures(textOf(await this.current()))[this.followed.index];
    await this.revealSource(range ?? (picture && { from: picture.from, to: picture.from }));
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
