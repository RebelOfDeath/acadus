import path from 'node:path';
import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  type SlideTemplate,
  SlideExportServiceKey,
  SlideTemplateServiceKey,
} from '@acadus/core';
import type { SlideEditorSettings } from '@acadus/webview-ui/slides/protocol';
import { registerCommand, restorePanels, workspaceOf } from '../page/host';
import { textOf } from '../page/session';
import { DocumentVersions } from '../page/versions';
import type { AcadusShell } from '../shell/AcadusShell';
import { TIKZ_COMMANDS } from '../tikz/ids';
import { deckPath, isDeck, latexText, slideAt, slideStarts } from './deck';
import type { SlidesPanelState } from './html';
import {
  DECK_CONTEXT_KEY,
  SLIDES_COMMANDS,
  SLIDES_EDITOR_VIEW_TYPE,
  SLIDES_PANEL_VIEW_TYPE,
  TYPING_CONTEXT_KEY,
} from './ids';
import { exportName, settingsOf } from './messages';
import { PresentationServer, writePresentation } from './present';
import { SlideEditorSession, type SlidesHostContext } from './session';

const SHOWN_KEY = 'acadus.slides.shown';
const MAX_SHOWN = 100;
const CONTEXT_DELAY_MS = 300;

const config = (): vscode.WorkspaceConfiguration =>
  vscode.workspace.getConfiguration('acadus.slides');

const isTex = (uri: vscode.Uri): boolean => /\.tex$/i.test(uri.path);

/**
 * The slide editor: the custom editor of `.tex` files, the editor beside the source, the CodeLens above each slide
 * and the commands. Nothing is read and no program runs until an editor or a command needs it.
 */
export function activateSlides(shell: AcadusShell): vscode.Disposable {
  const { prompts } = shell.platform;
  const sessions = new Set<SlideEditorSession>();
  const server = new PresentationServer();
  const memory = shell.context.workspaceState;
  /** Answers to file dialogs that a test gives beforehand, and what the browser was asked to open. */
  const testing = { answers: [] as (string | null)[], opened: [] as string[], browser: true };

  const askFile = async <T>(ask: () => PromiseLike<T>, given: (uri: vscode.Uri) => T) => {
    const answer = testing.answers.shift();
    if (answer === undefined) return await ask();
    return answer === null ? undefined : given(vscode.Uri.file(answer));
  };

  const host: SlidesHostContext = {
    extensionUri: shell.context.extensionUri,
    log: shell.log,
    record: shell.context.extensionMode !== vscode.ExtensionMode.Production,
    versions: new DocumentVersions(),
    sessions,
    settings: (): SlideEditorSettings => ({
      snap: config().get('snap', true),
      grid: config().get('grid', false),
      notes: config().get('notes', true),
    }),
    setSettings: async (settings) => {
      for (const [key, value] of Object.entries(settingsOf(settings)))
        if (config().get(key) !== value)
          await config().update(key, value, vscode.ConfigurationTarget.Global);
    },
    shownSlide: (uri) => memory.get<Record<string, number>>(SHOWN_KEY, {})[uri.toString()] ?? 0,
    rememberSlide: (uri, slide) => {
      const shown = memory.get<Record<string, number>>(SHOWN_KEY, {});
      const others = Object.entries(shown).filter(([deck]) => deck !== uri.toString());
      const kept = [...others.slice(1 - MAX_SHOWN), [uri.toString(), slide]];
      void memory.update(SHOWN_KEY, Object.fromEntries(kept));
    },
    typing: (field) => void shell.contextKeys.set(TYPING_CONTEXT_KEY, field),
    askSave: (options) =>
      askFile(
        () => vscode.window.showSaveDialog(options),
        (uri) => uri,
      ),
    askTemplateName: async (suggested) => {
      const name = await prompts.input({
        title: 'Save as template',
        prompt: 'Name of the template',
        value: suggested,
        validate: (value) => (value.trim() === '' ? 'Give the template a name.' : undefined),
      });
      if (!name?.trim()) return undefined;
      const inProject = await prompts.pick(
        [
          {
            value: false,
            label: 'My templates',
            detail: 'For every project on this computer, in ~/.acadus/slide-templates',
          },
          {
            value: true,
            label: 'This project',
            detail: 'For everyone who works on it, in .acadus/slide-templates',
          },
        ],
        { title: 'Where should the template be kept?' },
      );
      return inProject === undefined ? undefined : { name: name.trim(), inProject };
    },
    askTemplateSource: async () => {
      // The file dialogs of Windows and Linux show either files or folders.
      const folder = await prompts.pick(
        [
          { value: true, label: 'A folder', detail: 'With a .tex file and its styles and images' },
          {
            value: false,
            label: 'A .tex file',
            detail: 'The styles, images and fonts it needs are copied with it',
          },
        ],
        { title: 'Add a template from' },
      );
      if (folder === undefined) return undefined;
      const picked = await askFile(
        () =>
          vscode.window.showOpenDialog({
            canSelectFiles: !folder,
            canSelectFolders: folder,
            openLabel: 'Add template',
            ...(folder ? {} : { filters: { LaTeX: ['tex'] } }),
          }),
        (uri) => [uri],
      );
      return picked?.[0];
    },
    present: async (deck, html) => {
      const workspace = await workspaceOf(shell, deck);
      const folder = path.join(workspace.platform.env.cacheDir, 'slides', 'present');
      const file = await writePresentation(folder, deck.toString(), html);
      // A browser on another machine does not see this file. The editor forwards the port to it.
      const away = !!vscode.env.remoteName || vscode.env.uiKind === vscode.UIKind.Web;
      const target = away
        ? vscode.Uri.parse(await server.urlOf(file), true)
        : vscode.Uri.file(file);
      if (!testing.browser) {
        testing.opened.push(file);
        return true;
      }
      return await vscode.env.openExternal(target);
    },
    editDiagram: (deck, figureIndex, panel) =>
      void vscode.commands.executeCommand(TIKZ_COMMANDS.edit, deck, figureIndex, panel.viewColumn),
  };

  const panelIcon = vscode.Uri.joinPath(shell.context.extensionUri, 'media', 'acadus.svg');

  const createSession = async (
    panel: vscode.WebviewPanel,
    document: vscode.TextDocument,
    slide: number | undefined,
    kind: 'panel' | 'custom',
  ): Promise<SlideEditorSession> =>
    new SlideEditorSession(
      host,
      await workspaceOf(shell, document.uri),
      panel,
      document,
      slide,
      kind,
    );

  const sessionsOf = (uri: vscode.Uri): SlideEditorSession[] =>
    [...sessions].filter((s) => s.uri.toString() === uri.toString());

  const openBeside = async (
    document: vscode.TextDocument,
    offset: number | undefined,
  ): Promise<SlideEditorSession> => {
    const shown = sessionsOf(document.uri).find((s) => s.kind === 'panel');
    if (shown) {
      if (offset !== undefined) shown.show(offset);
      shown.panel.reveal(shown.panel.viewColumn);
      return shown;
    }
    const panel = vscode.window.createWebviewPanel(
      SLIDES_PANEL_VIEW_TYPE,
      `Slides: ${path.basename(document.uri.fsPath)}`,
      vscode.ViewColumn.Beside,
      { enableScripts: true, retainContextWhenHidden: true },
    );
    panel.iconPath = panelIcon;
    try {
      const slide = offset === undefined ? undefined : slideAt(textOf(document), offset);
      return await createSession(panel, document, slide, 'panel');
    } catch (error) {
      panel.dispose();
      throw error;
    }
  };

  /** The slide editor of a deck: the one that is open, else beside its source, else in the whole editor area. */
  const openEditor = async (
    document: vscode.TextDocument,
    offset?: number,
  ): Promise<SlideEditorSession | undefined> => {
    const { uri } = document;
    const open = sessionsOf(uri).find((s) => s.panel.active) ?? sessionsOf(uri)[0];
    if (open) {
      if (offset !== undefined) open.show(offset);
      open.panel.reveal(open.panel.viewColumn);
      return open;
    }
    const beside = vscode.window.visibleTextEditors.some(
      (e) => e.document.uri.toString() === uri.toString(),
    );
    if (beside) return await openBeside(document, offset);
    if (offset !== undefined) host.rememberSlide(uri, slideAt(textOf(document), offset));
    await vscode.commands.executeCommand('vscode.openWith', uri, SLIDES_EDITOR_VIEW_TYPE);
    return sessionsOf(uri).find((s) => s.kind === 'custom');
  };

  /** The deck a command is about: the file it was called on, else the one of the active editor. */
  const deckFor = async (target: unknown): Promise<vscode.TextDocument | undefined> => {
    const uri =
      target instanceof vscode.Uri
        ? target
        : ([...sessions].find((s) => s.panel.active)?.uri ??
          vscode.window.activeTextEditor?.document.uri);
    if (!uri || !isTex(uri)) {
      void vscode.window.showInformationMessage('Open the .tex file of a presentation first.');
      return undefined;
    }
    const document = await vscode.workspace.openTextDocument(uri);
    if (isDeck(document.getText())) return document;
    const make = 'New Presentation';
    void vscode.window
      .showInformationMessage(`${path.basename(uri.fsPath)} is not a Beamer presentation.`, make)
      .then((answer) => {
        if (answer === make) void vscode.commands.executeCommand(SLIDES_COMMANDS.new);
      });
    return undefined;
  };

  /** `Edit Slides`: from the editor title, a context menu, the palette or a CodeLens (with the line of its slide). */
  const edit = async (target?: unknown, line?: unknown): Promise<void> => {
    const document = await deckFor(target);
    if (!document) return;
    const editor = vscode.window.visibleTextEditors.find((e) => e.document === document);
    const position =
      typeof line === 'number' ? new vscode.Position(line, 0) : editor?.selection.active;
    // Offsets of the page count a line ending as one.
    const offset =
      position &&
      textOf(document).split('\n').slice(0, position.line).join('\n').length +
        (position.line > 0 ? 1 : 0) +
        position.character;
    if (typeof line === 'number') await openBeside(document, offset);
    else await openEditor(document, offset);
  };

  const showDialog =
    (dialog: 'export' | 'present') =>
    async (target?: unknown): Promise<void> => {
      const document = await deckFor(target);
      if (document) (await openEditor(document))?.showDialog(dialog);
    };

  const exportPdf = async (target?: unknown): Promise<void> => {
    const document = await deckFor(target);
    if (!document) return;
    const workspace = await workspaceOf(shell, document.uri);
    const handout = await prompts.pick(
      [
        { value: false, label: 'Slides', detail: 'One page for each step' },
        { value: true, label: 'Handout', detail: 'One page for each slide, without the steps' },
      ],
      { title: 'Export slides to PDF' },
    );
    if (handout === undefined) return;
    const file = document.uri.fsPath;
    const stem = path.basename(file).replace(/\.\w+$/, '');
    const saved = await host.askSave({
      defaultUri: vscode.Uri.file(
        path.join(path.dirname(file), exportName(`${stem}${handout ? '-handout' : ''}`, 'pdf')),
      ),
      filters: { PDF: ['pdf'] },
      title: 'Export slides',
    });
    if (!saved) return;
    if (saved.toString() === document.uri.toString())
      throw new Error('Choose another file: this one holds the slides.');
    const result = await prompts.withProgress(
      { title: `Exporting ${path.basename(file)}` },
      async ({ token }) =>
        await workspace
          .get(SlideExportServiceKey)
          .exportPdf({ file, source: textOf(document) }, { handout }, token),
    );
    if (!result.ok) {
      if (result.kind === 'cancelled') return;
      const [problem] = result.problems;
      const place = problem?.line === undefined ? '' : `Line ${problem.line}: `;
      throw new Error(
        `The slides could not be exported. ${place}${problem?.message ?? 'TeX did not finish.'}`,
      );
    }
    await vscode.workspace.fs.writeFile(saved, result.data);
    const open = 'Open';
    void vscode.window
      .showInformationMessage(`${path.basename(saved.fsPath)} is saved.`, open)
      .then((answer) => {
        if (answer === open) void vscode.commands.executeCommand('vscode.open', saved);
      });
  };

  /** The folder a new deck is offered in: the one at hand, when it is in the project. */
  const folderFor = async (
    target: unknown,
  ): Promise<{ workspace: AcadusWorkspace; folder: string } | undefined> => {
    const at = target instanceof vscode.Uri ? target : vscode.window.activeTextEditor?.document.uri;
    const known = at && at.scheme === 'file' && vscode.workspace.getWorkspaceFolder(at);
    const root = vscode.workspace.workspaceFolders?.[0];
    if (!known) {
      if (!root) return undefined;
      const workspace = await workspaceOf(shell, vscode.Uri.joinPath(root.uri, 'slides.tex'));
      return { workspace, folder: '' };
    }
    const { type } = await Promise.resolve(vscode.workspace.fs.stat(at)).catch(() => ({
      type: vscode.FileType.File,
    }));
    const folder = type & vscode.FileType.Directory ? at.fsPath : path.dirname(at.fsPath);
    const workspace = await workspaceOf(shell, vscode.Uri.file(path.join(folder, 'slides.tex')));
    const relative = path.relative(workspace.root, folder).split(path.sep).join('/');
    return { workspace, folder: relative.startsWith('..') ? '' : relative };
  };

  const lacks = ({ missing }: SlideTemplate): string =>
    `Needs ${missing.map((m) => m.package ?? m.file).join(', ')}, which this TeX installation does not have.`;

  /** `New Presentation`: a deck from a template, opened in the slide editor. */
  const create = async (target?: unknown): Promise<void> => {
    const place = await folderFor(target);
    if (!place) {
      void vscode.window.showInformationMessage('Open a folder first.');
      return;
    }
    const { workspace, folder } = place;
    const templates = workspace.get(SlideTemplateServiceKey);
    const origins = { 'built-in': '', project: 'This project', personal: 'My templates' } as const;
    const template = await prompts.pick(
      (await templates.list()).map((t) => ({
        value: t.id,
        label: t.name,
        ...(origins[t.origin] ? { description: origins[t.origin] } : {}),
        detail: t.missing.length > 0 ? lacks(t) : t.description,
      })),
      { title: 'New presentation', placeholder: 'Choose a template. You can change it later.' },
    );
    if (template === undefined) return;
    const written = await prompts.input({
      title: 'New presentation',
      prompt: `File name, in ${workspace.name}`,
      value: folder ? `${folder}/slides.tex` : 'slides.tex',
      validate: (value) =>
        deckPath(value)
          ? undefined
          : 'Use letters, digits, spaces, dots, hyphens and underscores, and / for a folder.',
    });
    const relative = written === undefined ? undefined : deckPath(written);
    if (!relative) return;
    const title = await prompts.input({
      title: 'New presentation',
      prompt: 'Title of the talk. You can leave it empty.',
    });
    if (title === undefined) return;
    const file = workspace.resolve(relative);
    if (workspace.relativeOf(file) === undefined) throw new Error('Choose a file in the project.');
    const made = await templates.create(
      template,
      file,
      title.trim() ? { title: latexText(title.trim()) } : {},
    );
    if (made.warnings.length > 0) void vscode.window.showWarningMessage(made.warnings.join(' '));
    await vscode.commands.executeCommand(
      'vscode.openWith',
      vscode.Uri.file(made.file),
      SLIDES_EDITOR_VIEW_TYPE,
    );
  };

  const lensChanged = new vscode.EventEmitter<void>();
  const lenses: vscode.CodeLensProvider = {
    onDidChangeCodeLenses: lensChanged.event,
    provideCodeLenses(document) {
      const source = document.getText();
      if (!config().get('codeLens', true) || !isDeck(source)) return [];
      const starts = slideStarts(source);
      // A deck without slides has nothing else to click on.
      return (starts.length > 0 ? starts : [0]).map((start) => {
        const { line } = document.positionAt(start);
        return new vscode.CodeLens(new vscode.Range(line, 0, line, 0), {
          title: 'Edit slides',
          command: SLIDES_COMMANDS.edit,
          arguments: [document.uri, line],
        });
      });
    },
  };

  let contextTimer: ReturnType<typeof setTimeout> | undefined;
  /** The menus of a paper do not offer the slide editor. */
  const refreshContext = (): void => {
    const document = vscode.window.activeTextEditor?.document;
    // Without a text editor, for example in the slide editor itself, the last answer stands.
    if (!document) return;
    void shell.contextKeys.set(DECK_CONTEXT_KEY, isTex(document.uri) && isDeck(document.getText()));
  };

  const run = (command: string, handler: (...args: unknown[]) => unknown): vscode.Disposable =>
    registerCommand(shell, command, handler);

  refreshContext();
  const disposables: vscode.Disposable[] = [
    server,
    lensChanged,
    vscode.languages.registerCodeLensProvider({ scheme: 'file', pattern: '**/*.tex' }, lenses),
    run(SLIDES_COMMANDS.edit, edit),
    run(SLIDES_COMMANDS.new, create),
    run(SLIDES_COMMANDS.exportPowerPoint, showDialog('export')),
    run(SLIDES_COMMANDS.exportPdf, exportPdf),
    run(SLIDES_COMMANDS.present, showDialog('present')),
    vscode.commands.registerCommand(SLIDES_COMMANDS.keyHandled, () => undefined),
    vscode.window.registerCustomEditorProvider(
      SLIDES_EDITOR_VIEW_TYPE,
      {
        resolveCustomTextEditor: async (document, panel) => {
          await shell.workspaces.ready;
          await createSession(panel, document, undefined, 'custom');
        },
      },
      {
        webviewOptions: { retainContextWhenHidden: true },
        supportsMultipleEditorsPerDocument: true,
      },
    ),
    restorePanels(shell, SLIDES_PANEL_VIEW_TYPE, async (panel, document, saved) => {
      panel.iconPath = panelIcon;
      const { slide } = saved as Partial<SlidesPanelState>;
      await createSession(panel, document, typeof slide === 'number' ? slide : undefined, 'panel');
    }),
    vscode.window.onDidChangeActiveTextEditor(refreshContext),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document !== vscode.window.activeTextEditor?.document || !isTex(e.document.uri)) return;
      clearTimeout(contextTimer);
      contextTimer = setTimeout(refreshContext, CONTEXT_DELAY_MS);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration('acadus.slides')) return;
      lensChanged.fire();
      const settings = host.settings();
      for (const session of sessions) session.settingsChanged(settings);
    }),
  ];
  if (shell.context.extensionMode !== vscode.ExtensionMode.Production) {
    disposables.push(
      vscode.commands.registerCommand(SLIDES_COMMANDS.sessions, () =>
        [...sessions].map((s) => ({
          kind: s.kind,
          uri: s.uri.toString(),
          slide: s.slideIndex,
          ready: s.readyCount,
          sent: [...s.sent],
          problems: [...s.problems],
        })),
      ),
      vscode.commands.registerCommand(
        SLIDES_COMMANDS.receive,
        (uri: string, kind: string, message: unknown) => {
          for (const s of sessions)
            if (s.uri.toString() === uri && s.kind === kind) s.receive(message);
        },
      ),
      vscode.commands.registerCommand(SLIDES_COMMANDS.answer, (file?: string | null) => {
        testing.browser = false;
        if (file !== undefined) testing.answers.push(file);
        return testing.opened;
      }),
    );
  }

  return {
    dispose: () => {
      clearTimeout(contextTimer);
      for (const session of [...sessions]) session.dispose();
      for (const d of disposables.splice(0)) d.dispose();
    },
  };
}
