import path from 'node:path';
import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  findTikzPictures,
  normalizeEol,
  TikzContextServiceKey,
  TikzGraphicsServiceKey,
} from '@acadus/core';
import type { EditorSettings } from '@acadus/webview-ui/tikz/protocol';
import type { AcadusShell } from '../shell/AcadusShell';
import { DocumentVersions, pictureAt } from './follow';
import type { PanelState } from './html';
import { TIKZ_COMMANDS, TIKZ_EDITOR_VIEW_TYPE, TIKZ_PANEL_VIEW_TYPE } from './ids';
import { loadsTikz, preambleInsertion } from './libraries';
import { TikzEditorSession, type TikzHostContext } from './session';

const SOURCE_FILE = /\.(tex|tikz)$/i;
const DIAGRAM_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const NEW_DIAGRAM = '\\begin{tikzpicture}\n\\end{tikzpicture}\n';

const config = (): vscode.WorkspaceConfiguration =>
  vscode.workspace.getConfiguration('acadus.tikz');

/**
 * The diagram editor: the `.tikz` custom editor, the editor beside the source, the CodeLens above each picture
 * and the commands. Nothing is read and no program runs until an editor or a command needs it, and the diagram
 * engine runs in the webview only.
 */
export function activateTikz(shell: AcadusShell): vscode.Disposable {
  const sessions = new Set<TikzEditorSession>();
  const host: TikzHostContext = {
    extensionUri: shell.context.extensionUri,
    log: shell.log,
    record: shell.context.extensionMode !== vscode.ExtensionMode.Production,
    versions: new DocumentVersions(),
    sessions,
    settings: (): EditorSettings => ({
      snap: config().get('snap', true),
      grid: config().get('grid', true),
      autoPreview: config().get('autoPreview', true),
    }),
    setSettings: async (settings) => {
      for (const key of ['snap', 'grid', 'autoPreview'] as const) {
        const value = settings?.[key];
        if (typeof value === 'boolean' && config().get(key) !== value)
          await config().update(key, value, vscode.ConfigurationTarget.Global);
      }
    },
    confirm: (title, message, confirmLabel) =>
      shell.platform.prompts.confirm({ title, message, confirmLabel }),
  };

  const workspaceOf = async (uri: vscode.Uri): Promise<AcadusWorkspace> => {
    const tracked = shell.workspaces.forUri(uri);
    if (tracked) return tracked;
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (uri.scheme !== 'file' || !folder)
      throw new Error('Save the file in a folder of this window first.');
    return await shell.workspaces.ensure(folder);
  };

  const createSession = async (
    panel: vscode.WebviewPanel,
    document: vscode.TextDocument,
    figureIndex: number,
    kind: 'panel' | 'custom',
  ): Promise<TikzEditorSession> =>
    new TikzEditorSession(
      host,
      await workspaceOf(document.uri),
      panel,
      document,
      figureIndex,
      kind,
    );

  const panelIcon = vscode.Uri.joinPath(shell.context.extensionUri, 'media', 'acadus.svg');

  const openBeside = async (document: vscode.TextDocument, figureIndex: number): Promise<void> => {
    const shown = [...sessions].find(
      (s) => s.kind === 'panel' && s.uri.toString() === document.uri.toString(),
    );
    if (shown) {
      if (shown.figureIndex !== figureIndex) shown.show(figureIndex);
      shown.panel.reveal(shown.panel.viewColumn);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      TIKZ_PANEL_VIEW_TYPE,
      `Diagram: ${path.basename(document.uri.fsPath)}`,
      vscode.ViewColumn.Beside,
      { enableScripts: true, retainContextWhenHidden: true },
    );
    panel.iconPath = panelIcon;
    try {
      await createSession(panel, document, figureIndex, 'panel');
    } catch (error) {
      panel.dispose();
      throw error;
    }
  };

  /** `Edit TikZ Diagram`: from the editor title, a context menu, the palette or a CodeLens. */
  const edit = async (target?: unknown, index?: unknown): Promise<void> => {
    const uri =
      target instanceof vscode.Uri ? target : vscode.window.activeTextEditor?.document.uri;
    if (!uri || !SOURCE_FILE.test(uri.path)) {
      void vscode.window.showInformationMessage('Open a .tex or .tikz file first.');
      return;
    }
    const document = await vscode.workspace.openTextDocument(uri);
    const pictures = findTikzPictures(document.getText());
    if (pictures.length === 0) {
      void vscode.window.showInformationMessage(
        `${path.basename(uri.fsPath)} has no tikzpicture. Use New TikZ Diagram to make one.`,
      );
      return;
    }
    const editor = vscode.window.visibleTextEditors.find(
      (e) => e.document.uri.toString() === uri.toString(),
    );
    const figureIndex =
      typeof index === 'number'
        ? index
        : pictureAt(pictures, editor ? document.offsetAt(editor.selection.active) : 0);
    await openBeside(document, figureIndex);
  };

  /** `New TikZ Diagram`: a `.tikz` file in the figures folder, input at the caret of the open `.tex` file. */
  const create = async (): Promise<void> => {
    const editor = vscode.window.activeTextEditor;
    const source =
      editor && editor.document.uri.scheme === 'file' && /\.tex$/i.test(editor.document.uri.path)
        ? editor
        : undefined;
    const folder = source
      ? vscode.workspace.getWorkspaceFolder(source.document.uri)
      : vscode.workspace.workspaceFolders?.[0];
    if (!folder) {
      void vscode.window.showInformationMessage('Open a folder first.');
      return;
    }
    const anchor = source?.document.uri ?? vscode.Uri.joinPath(folder.uri, 'main.tex');
    const workspace = await workspaceOf(anchor);
    const text = source ? normalizeEol(source.document.getText()) : undefined;
    const context = await workspace.get(TikzContextServiceKey).contextFor(anchor.fsPath, text);
    const figures = await workspace.get(TikzGraphicsServiceKey).figuresFolder(anchor.fsPath, text);
    const name = await shell.platform.prompts.input({
      title: 'New TikZ diagram',
      prompt: `File name, created in ${path.relative(workspace.root, figures) || '.'}`,
      placeholder: 'model-overview',
      validate: (value) =>
        DIAGRAM_NAME.test(value.replace(/\.tikz$/i, ''))
          ? undefined
          : 'Use letters, digits, hyphens and underscores.',
    });
    const stem = name?.trim().replace(/\.tikz$/i, '');
    if (!stem || !DIAGRAM_NAME.test(stem)) return;
    const file = path.join(figures, `${stem}.tikz`);
    if (workspace.relativeOf(file) === undefined) return;
    try {
      await workspace.platform.fs.createExclusive(file, NEW_DIAGRAM);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      void vscode.window.showErrorMessage(`${stem}.tikz already exists.`);
      return;
    }
    if (source) {
      const written = path.relative(context.rootDir, file).split(path.sep).join('/');
      await source.edit((builder) => builder.replace(source.selection, `\\input{${written}}`));
      await offerTikz(context.rootFile, context.inlined);
    }
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    await openBeside(document, 0);
  };

  /** The paper needs `tikz` to compile what it inputs. */
  const offerTikz = async (rootFile: string | undefined, preamble: string): Promise<void> => {
    if (rootFile === undefined || loadsTikz(preamble)) return;
    const yes = await host.confirm(
      'Load TikZ',
      `${path.basename(rootFile)} does not load TikZ. Add \\usepackage{tikz}?`,
      'Add',
    );
    if (!yes) return;
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(rootFile));
    const insertion = preambleInsertion(normalizeEol(document.getText()), '\\usepackage{tikz}');
    const change = new vscode.WorkspaceEdit();
    change.insert(
      document.uri,
      // The insertion point is the start of a line, the same with either line ending.
      new vscode.Position(
        normalizeEol(document.getText()).slice(0, insertion.offset).split('\n').length - 1,
        0,
      ),
      insertion.text,
    );
    await vscode.workspace.applyEdit(change);
  };

  const lensChanged = new vscode.EventEmitter<void>();
  const lenses: vscode.CodeLensProvider = {
    onDidChangeCodeLenses: lensChanged.event,
    provideCodeLenses(document) {
      if (!config().get('codeLens', true)) return [];
      return findTikzPictures(document.getText()).map((picture) => {
        const line = picture.startLine - 1;
        return new vscode.CodeLens(new vscode.Range(line, 0, line, 0), {
          title: 'Edit diagram',
          command: TIKZ_COMMANDS.edit,
          arguments: [document.uri, picture.index],
        });
      });
    },
  };

  const run = (command: string, handler: (...args: unknown[]) => unknown): vscode.Disposable =>
    vscode.commands.registerCommand(command, async (...args: unknown[]) => {
      try {
        await shell.workspaces.ready;
        return await handler(...args);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        shell.log.error(`${command} failed: ${message}`);
        void vscode.window.showErrorMessage(message);
        return undefined;
      }
    });

  const disposables: vscode.Disposable[] = [
    lensChanged,
    vscode.languages.registerCodeLensProvider(
      { scheme: 'file', pattern: '**/*.{tex,tikz}' },
      lenses,
    ),
    run(TIKZ_COMMANDS.edit, edit),
    run(TIKZ_COMMANDS.new, create),
    vscode.commands.registerCommand(TIKZ_COMMANDS.keyHandled, () => undefined),
    vscode.window.registerCustomEditorProvider(
      TIKZ_EDITOR_VIEW_TYPE,
      {
        resolveCustomTextEditor: async (document, panel) => {
          await shell.workspaces.ready;
          await createSession(panel, document, 0, 'custom');
        },
      },
      {
        webviewOptions: { retainContextWhenHidden: true },
        supportsMultipleEditorsPerDocument: true,
      },
    ),
    vscode.window.registerWebviewPanelSerializer(TIKZ_PANEL_VIEW_TYPE, {
      deserializeWebviewPanel: async (panel, state) => {
        const saved = state as Partial<PanelState> | undefined;
        try {
          if (typeof saved?.uri !== 'string') throw new Error('Nothing to restore.');
          const document = await vscode.workspace.openTextDocument(vscode.Uri.parse(saved.uri));
          await shell.workspaces.ready;
          panel.iconPath = panelIcon;
          await createSession(panel, document, saved.figureIndex ?? 0, 'panel');
        } catch (error) {
          shell.log.info(`A diagram editor was not restored: ${String(error)}`);
          panel.dispose();
        }
      },
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration('acadus.tikz')) return;
      lensChanged.fire();
      const settings = host.settings();
      for (const session of sessions) session.settingsChanged(settings);
    }),
  ];
  if (shell.context.extensionMode !== vscode.ExtensionMode.Production) {
    disposables.push(
      vscode.commands.registerCommand(TIKZ_COMMANDS.sessions, () =>
        [...sessions].map((s) => ({
          kind: s.kind,
          uri: s.uri.toString(),
          figureIndex: s.figureIndex,
          ready: s.readyCount,
          sent: [...s.sent],
          problems: [...s.problems],
        })),
      ),
      vscode.commands.registerCommand(
        TIKZ_COMMANDS.receive,
        (uri: string, kind: string, message: unknown) => {
          for (const s of sessions)
            if (s.uri.toString() === uri && s.kind === kind) s.receive(message);
        },
      ),
    );
  }

  return {
    dispose: () => {
      for (const session of [...sessions]) session.dispose();
      for (const d of disposables.splice(0)) d.dispose();
    },
  };
}
