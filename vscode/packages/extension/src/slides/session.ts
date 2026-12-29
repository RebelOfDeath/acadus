import path from 'node:path';
import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  type CompiledSlides,
  CancellationTokenSource,
  hasOwnPreamble,
  readSlideImage,
  type SlideCompileResult,
  SlideCompileServiceKey,
  type SlideTemplate,
  SlideTemplateError,
  type SlideTemplateService,
  SlideTemplateServiceKey,
  type TikzContext,
  TikzContextServiceKey,
  type TikzImportResult,
} from '@acadus/core';
import type {
  ApplyResult,
  CompiledPages,
  CompileResult,
  ImportResult,
  OpenState,
  SlideEditorSettings,
  SlidesProtocol,
  TemplateInfo,
  ValueInfo,
} from '@acadus/webview-ui/slides/protocol';
import { iconRequests } from '../page/icons';
import { DocumentPageSession, type PageHost, type PageKind, textOf } from '../page/session';
import { makeNonce } from '../pdf/html';
import { commandHandler, RequestError } from '../views/messaging';
import { slideAt, slideStarts } from './deck';
import { slidesHtml, type SlidesPanelState } from './html';
import { changesOf, compileOf, exportSummary, fileOf, MAX_FILE_BYTES, slideOf } from './messages';
import { deckReads } from './reads';
import { deckValues } from './values';

/** What the sessions of one window share. */
export interface SlidesHostContext extends PageHost {
  readonly sessions: Set<SlideEditorSession>;
  settings(): SlideEditorSettings;
  setSettings(settings: unknown): Promise<void>;
  /** The slide that each deck showed last, also after the window reloads. */
  shownSlide(uri: vscode.Uri): number;
  rememberSlide(uri: vscode.Uri, slide: number): void;
  /** A field of a page that takes typing gained or lost the focus. */
  typing(field: boolean): void;
  askSave(options: vscode.SaveDialogOptions): Promise<vscode.Uri | undefined>;
  askTemplateName(suggested: string): Promise<{ name: string; inProject: boolean } | undefined>;
  askTemplateSource(): Promise<vscode.Uri | undefined>;
  /** Writes a presentation to the cache folder and opens it in the browser. */
  present(deck: vscode.Uri, html: string): Promise<boolean>;
  editDiagram(deck: vscode.Uri, figureIndex: number, panel: vscode.WebviewPanel): void;
}

const PREAMBLE_DELAY_MS = 400;
const FILES_DELAY_MS = 300;
const VALUES_DELAY_MS = 300;
/** How long a save waits for what is typed in the page and not in the document yet. */
const SAVE_WAIT_MS = 60;
const PT_PER_CM = 72.27 / 2.54;
/** Of an image without a readable size: about 5 cm. */
const DEFAULT_IMAGE_PT = 142;
const PREAMBLE_FILE = /\.(tex|sty|cls|tikz)$/i;
const FILES =
  '**/*.{png,PNG,jpg,JPG,jpeg,JPEG,pdf,PDF,eps,svg,tex,sty,cls,tikz,bib,csv,dat,txt,py,R,c,cpp,java,js,ts}';

let lanes = 0;

function protocolImport(result: TikzImportResult): ImportResult {
  if (!result.ok) {
    return result.needsRaster
      ? {
          ok: false,
          needsRaster: true,
          reason: 'No program here turns this SVG into a PDF (rsvg-convert, inkscape or cairosvg).',
        }
      : { ok: false, reason: result.reason };
  }
  const { path: written, asset, note } = result.image;
  const size = asset.status === 'resolved' ? asset : undefined;
  return {
    ok: true,
    image: {
      path: written,
      widthCm: (size?.widthPt || DEFAULT_IMAGE_PT) / PT_PER_CM,
      heightCm: (size?.heightPt || DEFAULT_IMAGE_PT) / PT_PER_CM,
      ...(note ? { note } : {}),
    },
  };
}

const compiledPages = ({ pdf, marks, overfull }: CompiledSlides): CompiledPages => ({
  pdfBase64: Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength).toString('base64'),
  marks,
  overfull,
});

export function protocolCompile(result: SlideCompileResult): CompileResult {
  if (result.ok) return { ok: true, durationMs: result.durationMs, ...compiledPages(result) };
  const { kind, problems, log, partial } = result;
  return {
    ok: false,
    kind,
    problems,
    ...(log === undefined ? {} : { log }),
    ...(partial ? { partial: compiledPages(partial) } : {}),
  };
}

/** One slide editor: a webview that shows one Beamer deck. The JetBrains host is `ui/slides/SlideSession.kt`. */
export class SlideEditorSession extends DocumentPageSession<SlidesProtocol> {
  private context: TikzContext | undefined;
  /** What the page has. */
  private values: ValueInfo[] = [];
  private slide: number;
  /** A dialog to show once the page has the deck. */
  private dialog: 'export' | 'present' | undefined;
  /** Another editor of the same deck compiles in its own lane. */
  private readonly lane = `editor ${++lanes}`;
  private readonly closing = new CancellationTokenSource();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly ctx: SlidesHostContext,
    workspace: AcadusWorkspace,
    panel: vscode.WebviewPanel,
    document: vscode.TextDocument,
    slide: number | undefined,
    kind: PageKind,
  ) {
    super('Slide editor', ctx, workspace, panel, document, kind);
    this.slide = slide ?? ctx.shownSlide(document.uri);
    ctx.sessions.add(this);

    const media = vscode.Uri.joinPath(ctx.extensionUri, 'media', 'webview', 'slides');
    // pdf.js is the same for both pages, so the package has its worker and decoders in the folder of the PDF viewer.
    const pdf = vscode.Uri.joinPath(ctx.extensionUri, 'media', 'webview', 'pdf');
    this.start(
      media,
      {
        requests: {
          applyChanges: (p) => this.turn(() => this.applyChanges(p)),
          compile: (p) => this.compile(p),
          importImage: async (p) => protocolImport(await this.importImage(p.name, p.dataBase64)),
          pickImages: async () => (await this.pickImages('Add to slide')).map(protocolImport),
          importUris: async ({ uris }) => (await this.importUris(uris)).map(protocolImport),
          readImage: ({ name }) => this.readImage(name),
          listTemplates: () => this.listTemplates(),
          applyTemplate: ({ id }) => this.turn(() => this.applyTemplate(id)),
          saveTemplate: () => this.templateAnswer(() => this.saveTemplate()),
          addTemplate: () => this.templateAnswer(() => this.addTemplate()),
          saveFile: (p) => this.saveFile(p),
          present: ({ html }) => this.present(html),
          ...iconRequests(workspace),
          command: commandHandler((id, args) => vscode.commands.executeCommand(id, ...args)),
        },
        notifications: {
          ready: () => this.ready(),
          selection: (p) => this.selected(p),
          openSource: ({ range }) => void this.revealSource(range, this.otherColumn()),
          editDiagram: ({ figureIndex }) => {
            const index = slideOf(figureIndex);
            if (index !== undefined) ctx.editDiagram(this.uri, index, panel);
          },
          undo: () => void this.turn(() => this.history('undo')),
          redo: () => void this.turn(() => this.history('redo')),
          setSettings: (settings) => void ctx.setSettings(settings),
          exported: (p) => ctx.log.info(exportSummary((p as { report?: unknown })?.report)),
          error: ({ message }) => this.pageError(message),
          // Not part of the protocol: the script around the page sends it (page/html.ts).
          ...({
            textFocus: (p: { field?: unknown }) => ctx.typing(p?.field === true),
          } as object),
        },
      },
      (assetBase) =>
        slidesHtml({
          cspSource: panel.webview.cspSource,
          assetBase,
          pdfBase: panel.webview.asWebviewUri(pdf).toString().replace(/\/$/, ''),
          nonce: makeNonce(),
          title: path.basename(document.uri.fsPath),
          language: vscode.env.language,
          state: this.panelState(),
        }),
      FILES,
      [pdf],
    );
    const { events } = workspace.platform;
    this.disposables.push(
      this.closing,
      events.on('graphRebuilt', () => this.valuesChanged()),
      events.on('stalenessUpdated', () => this.valuesChanged()),
      events.on('propagationCompleted', () => this.valuesChanged()),
      // TeX did not run before.
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.filesChanged()),
      vscode.workspace.onWillSaveTextDocument((e) => {
        if (e.document !== this.document || !this.panel.active) return;
        // The page writes a text field into the document when it sees the keys of Save, which the editor sees too.
        e.waitUntil(
          new Promise((resolve) => setTimeout(resolve, SAVE_WAIT_MS)).then(() =>
            this.turn(() => Promise.resolve([])),
          ),
        );
      }),
    );
  }

  get slideIndex(): number {
    return this.slide;
  }

  override dispose(): void {
    if (this.disposed) return;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.closing.cancel();
    this.ctx.sessions.delete(this);
    this.ctx.typing(false);
    super.dispose();
  }

  settingsChanged(settings: SlideEditorSettings): void {
    if (this.opened) this.emit('settings', settings);
  }

  /** Shows the slide at an offset of the document, for a place chosen outside the page. */
  show(offset: number): void {
    this.slide = slideAt(textOf(this.document), offset);
    if (this.opened) this.emit('sourceSelection', { range: { from: offset, to: offset } });
  }

  /** Shows a dialog of the page, now or once it has the deck. */
  showDialog(dialog: 'export' | 'present'): void {
    if (this.opened) this.emit('showDialog', { dialog });
    else this.dialog = dialog;
  }

  protected panelState(): SlidesPanelState {
    return { uri: this.document.uri.toString(), slide: this.slide };
  }

  // ------------------------------------------------------------ the document

  private async loadContext(): Promise<TikzContext> {
    const document = await this.current();
    this.context = await this.workspace
      .get(TikzContextServiceKey)
      .contextFor(document.uri.fsPath, textOf(document));
    return this.context;
  }

  /** The preamble of the file that inputs this one. Empty when the document has its own. */
  private get outerPreamble(): string {
    return this.context && !this.context.ownPreamble ? this.context.preamble : '';
  }

  protected async sendOpen(): Promise<void> {
    try {
      const { rootDir } = await this.loadContext();
      this.values = await deckValues(this.workspace, rootDir);
      const document = await this.current();
      const editable = await this.isEditable(document);
      // No `await` from here on: a change in between would be reported before this older text.
      const state: OpenState = {
        source: textOf(document),
        version: this.version(document),
        title: path.basename(document.uri.fsPath),
        preamble: this.outerPreamble,
        editable,
        settings: this.ctx.settings(),
        values: this.values,
        slide: this.slide,
      };
      this.opened = true;
      this.emit('open', state);
      const { dialog } = this;
      this.dialog = undefined;
      if (dialog) this.emit('showDialog', { dialog });
    } catch (error) {
      this.fail('The slides could not be opened', error);
    }
  }

  protected emitDocument(document: vscode.TextDocument): void {
    this.emit('document', {
      source: textOf(document),
      version: this.version(document),
      preamble: this.outerPreamble,
    });
  }

  protected documentChanged(event: vscode.TextDocumentChangeEvent): void {
    if (!this.opened) return;
    if (this.context?.ownPreamble !== hasOwnPreamble(textOf(event.document)))
      this.preambleChanged();
    this.emitDocument(event.document);
  }

  private applyChanges(params: { baseVersion: number }): Promise<ApplyResult> {
    const changes = changesOf(params);
    return changes
      ? this.applyReplacements(params.baseVersion, changes)
      : Promise.resolve({
          ok: false,
          stale: false,
          reason: 'The editor sent a change that cannot be made.',
        });
  }

  // ------------------------------------------------------------ watching

  private later(name: string, delay: number, work: () => unknown): void {
    if (this.disposed) return;
    clearTimeout(this.timers.get(name));
    this.timers.set(
      name,
      setTimeout(() => {
        if (this.opened && !this.disposed) void work();
      }, delay),
    );
  }

  private preambleChanged(): void {
    this.later('preamble', PREAMBLE_DELAY_MS, async () => {
      const before = this.outerPreamble;
      try {
        await this.loadContext();
        if (this.outerPreamble !== before) this.emitDocument(await this.current());
      } catch (error) {
        this.ctx.log.warn(`Slide editor: the preamble could not be read: ${String(error)}`);
      }
    });
  }

  private filesChanged(): void {
    this.later('files', FILES_DELAY_MS, () => this.emit('filesChanged'));
  }

  private valuesChanged(): void {
    this.later('values', VALUES_DELAY_MS, async () => {
      const { rootDir } = this.context ?? (await this.loadContext());
      const values = await deckValues(this.workspace, rootDir);
      if (JSON.stringify(values) === JSON.stringify(this.values)) return;
      this.values = values;
      this.emit('values', { values });
    });
  }

  private isValuesFile(file: string): boolean {
    const setting = this.workspace.platform.settings.get('acadus.latex.generatedValuesPath');
    return (
      file === this.workspace.resolve(setting) ||
      (path.basename(file) === 'acadus-values.tex' && path.dirname(file) === this.context?.rootDir)
    );
  }

  protected fileChanged(uri: vscode.Uri): void {
    const file = uri.fsPath;
    if (this.isValuesFile(file)) return this.valuesChanged();
    if (PREAMBLE_FILE.test(file)) this.preambleChanged();
    if (!this.context) return;
    const { inlined, dependencies, rootDir } = this.context;
    const text = [textOf(this.document), inlined, ...dependencies.map((d) => d.content)].join('\n');
    if (deckReads({ file: this.document.uri.fsPath, rootDir, text }, file)) this.filesChanged();
  }

  protected otherDocumentChanged(document: vscode.TextDocument): void {
    // Unsaved changes of the preamble count, as they do for a compile.
    if (PREAMBLE_FILE.test(document.uri.path)) this.preambleChanged();
  }

  // ------------------------------------------------------------ selection

  private selected(params: { slide: number; ranges: unknown }): void {
    const slide = slideOf(params?.slide);
    if (slide === undefined) return;
    const moved = slide !== this.slide;
    this.slide = slide;
    if (moved) {
      this.ctx.rememberSlide(this.uri, slide);
      this.postPanelState();
    }
    if (Array.isArray(params.ranges) && params.ranges.length > 0)
      return this.selectInSource(params.ranges);
    const editor = this.sourceEditor();
    // The source follows the slide list, but never moves under the person who types in it.
    if (!moved || !editor || editor === vscode.window.activeTextEditor) return;
    const start = slideStarts(editor.document.getText())[slide];
    if (start === undefined) return;
    const line = editor.document.positionAt(start).line;
    editor.revealRange(
      new vscode.Range(line, 0, line, 0),
      vscode.TextEditorRevealType.InCenterIfOutsideViewport,
    );
  }

  /** Where the source goes when it is not shown: not over this editor when that is beside it. */
  private otherColumn(): vscode.ViewColumn {
    if (this.kind === 'custom') return vscode.ViewColumn.Beside;
    return this.panel.viewColumn === vscode.ViewColumn.One
      ? vscode.ViewColumn.Two
      : vscode.ViewColumn.One;
  }

  // ------------------------------------------------------------ TeX and images

  private async compile(params: unknown): Promise<CompileResult> {
    const wanted = compileOf(params);
    if (!wanted) throw new RequestError('The editor sent no slides to compile.');
    if (!vscode.workspace.isTrusted) {
      return {
        ok: false,
        kind: 'failed',
        problems: [
          {
            message:
              'TeX does not run in a folder you have not trusted. Trust it to see the slides.',
          },
        ],
      };
    }
    const document = await this.current();
    return protocolCompile(
      await this.workspace.get(SlideCompileServiceKey).compile(
        {
          file: document.uri.fsPath,
          source: textOf(document),
          marked: wanted.source,
          scope: wanted.scope,
          lane: `${this.lane} ${wanted.lane}`,
        },
        this.closing.token,
      ),
    );
  }

  private async readImage(
    name: unknown,
  ): Promise<{ dataBase64: string; type: 'png' | 'jpeg' } | null> {
    if (typeof name !== 'string') return null;
    const document = await this.current();
    const image = await readSlideImage(
      this.workspace,
      document.uri.fsPath,
      textOf(document),
      name,
    ).catch(() => undefined);
    return image
      ? { dataBase64: Buffer.from(image.data).toString('base64'), type: image.type }
      : null;
  }

  // ------------------------------------------------------------ templates

  private get templates(): SlideTemplateService {
    return this.workspace.get(SlideTemplateServiceKey);
  }

  private async info(template: SlideTemplate): Promise<TemplateInfo> {
    const { id, name, description, origin, missing } = template;
    const preview = await this.templates.preview(template);
    return {
      id,
      name,
      description,
      origin,
      ...(preview === undefined ? {} : { preview }),
      missing: missing.map((needed) => needed.package ?? needed.file),
    };
  }

  private async listTemplates(): Promise<TemplateInfo[]> {
    return await Promise.all((await this.templates.list()).map((t) => this.info(t)));
  }

  private async applyTemplate(id: unknown): Promise<ApplyResult> {
    if (!(await this.isEditable(await this.current())))
      return { ok: false, stale: false, reason: 'This file is read only.' };
    for (let attempt = 0; ; attempt++) {
      const document = await this.current();
      const source = textOf(document);
      const version = this.version(document);
      try {
        const { edit, warnings } = await this.templates.apply(String(id), {
          file: document.uri.fsPath,
          source,
        });
        const applied = await this.applyReplacements(version, edit.changes);
        // Someone typed while the template was read. Its files are there now, so another try is quick.
        if (!applied.ok && applied.stale && attempt < 3) continue;
        if (applied.ok && warnings.length > 0) this.toast('info', warnings.join(' '));
        return applied;
      } catch (error) {
        if (!(error instanceof SlideTemplateError)) throw error;
        return { ok: false, stale: false, reason: error.message };
      }
    }
  }

  private async templateAnswer(
    work: () => Promise<{ template: SlideTemplate; notes: string[] } | undefined>,
  ): Promise<TemplateInfo | null> {
    try {
      const added = await work();
      if (!added) return null;
      if (added.notes.length > 0) this.toast('info', added.notes.join(' '));
      return await this.info(added.template);
    } catch (error) {
      if (error instanceof SlideTemplateError) throw new RequestError(error.message);
      throw error;
    }
  }

  private async saveTemplate(): ReturnType<Parameters<typeof this.templateAnswer>[0]> {
    const file = this.document.uri.fsPath;
    const asked = await this.ctx.askTemplateName(path.basename(file).replace(/\.\w+$/, ''));
    if (!asked) return undefined;
    return await this.templates.add(
      {
        from: file,
        source: textOf(await this.current()),
        to: asked.inProject ? 'project' : 'personal',
        name: asked.name,
      },
      this.closing.token,
    );
  }

  /** A template from elsewhere is the person's own, so that every project has it. */
  private async addTemplate(): ReturnType<Parameters<typeof this.templateAnswer>[0]> {
    const from = await this.ctx.askTemplateSource();
    return (
      from && (await this.templates.add({ from: from.fsPath, to: 'personal' }, this.closing.token))
    );
  }

  // ------------------------------------------------------------ files

  private async saveFile(params: unknown): Promise<boolean> {
    const file = fileOf(params);
    if (!file) throw new RequestError('The editor sent no file, or one that is too large.');
    const target = await this.ctx.askSave({
      defaultUri: vscode.Uri.file(path.join(path.dirname(this.uri.fsPath), file.name)),
      filters: { [file.extension === 'pptx' ? 'PowerPoint' : 'PDF']: [file.extension] },
      title: 'Export slides',
    });
    if (!target) return false;
    if (target.toString() === this.uri.toString())
      throw new RequestError('Choose another file: this one holds the slides.');
    await vscode.workspace.fs.writeFile(target, file.data);
    return true;
  }

  private async present(html: unknown): Promise<boolean> {
    if (typeof html !== 'string' || html.length > MAX_FILE_BYTES * 1.4)
      throw new RequestError('The editor sent no presentation, or one that is too large.');
    return await this.ctx.present(this.uri, html);
  }
}
