import * as vscode from 'vscode';
import type { Logger } from '@acadus/core';
import type { ViewerCommand } from '@acadus/webview-ui/src/pdf/protocol';
import { CliBackendProvider } from './backends';
import type { BackendProvider, PdfContext, PdfSettings } from './context';
import type { CompileController } from './CompileController';
import type { SyncController } from './SyncController';
import { installFollowCaret } from './followCaret';
import { EDITOR_VIEW_TYPE, PdfEditorProvider } from './PdfEditorProvider';
import { PREVIEW_VIEW_TYPE, isTex, openPreview, previewSerializer } from './preview';
import type { SessionInfo, ViewerSession } from './ViewerSession';
import { ViewStateStore } from './ViewStateStore';
import { vscodeSettings } from './vscodeSettings';

const HINT_KEY = 'acadus.pdf.hintDismissed';

/** Everything `registerPdf` takes. All of it is optional: the defaults work on their own. */
export interface PdfOptions {
  /** Where diagnostics go. Default: an `Acadus: PDF` output channel, created on first use. */
  log?: Logger;
  settings?: PdfSettings;
  /** The LaTeX services. Default: `synctex` and `latexmk` through `ProcessRunner` (see `PdfBackend`). */
  backends?: BackendProvider;
  /**
   * How a command id gets its handler. The default is `vscode.commands.registerCommand`; the extension shell passes
   * one that adds the handler to its command registry, since it declares `acadus.compile`, `acadus.openPdfPreview`
   * and `acadus.syncTexForward` itself.
   */
  registerCommand?: (id: string, handler: (...args: unknown[]) => unknown) => vscode.Disposable;
}

/** What the extension shell and the integration tests can use from the viewer. */
export interface PdfApi extends vscode.Disposable {
  /** The state of every open viewer. */
  sessions(): SessionInfo[];
  /** The open viewers themselves, for the tests. */
  liveSessions(): readonly ViewerSession[];
  /** Compile the manuscript of the folder that holds a path (the same as `Acadus: Compile Manuscript`). */
  compile(fsPath: string): Promise<void>;
  /** Propagation wrote the values file of a folder: check the PDF and the PDF sync mode (XC-16). */
  onValuesWritten(folder: string): void;
  /** A tracked folder is ready: compile if its PDF is missing (XC-51). */
  compileIfPdfMissing(folder: string): Promise<boolean>;
  openPreview(editor?: vscode.TextEditor): Promise<ViewerSession | undefined>;
}

/**
 * Registers the PDF viewer: the `.pdf` custom editor, the preview beside `.tex` editors and its serializer, the
 * follow-the-caret forward sync, the compile command and the triggers around it. Cheap: no process runs, no file is
 * read and no webview is created until a command or an editor needs one. The commands it handles are in
 * `commandIds`; their declarations, menus and the custom editor are in `contributions/pdf.json`.
 */
export function registerPdf(context: vscode.ExtensionContext, options: PdfOptions = {}): PdfApi {
  const disposables: vscode.Disposable[] = [];
  let channel: vscode.LogOutputChannel | undefined;
  const log: Logger =
    options.log ??
    ({
      trace: (m, ...a) =>
        (channel ??= vscode.window.createOutputChannel('Acadus: PDF', { log: true })).trace(
          m,
          ...a,
        ),
      debug: (m, ...a) =>
        (channel ??= vscode.window.createOutputChannel('Acadus: PDF', { log: true })).debug(
          m,
          ...a,
        ),
      info: (m, ...a) =>
        (channel ??= vscode.window.createOutputChannel('Acadus: PDF', { log: true })).info(m, ...a),
      warn: (m, ...a) =>
        (channel ??= vscode.window.createOutputChannel('Acadus: PDF', { log: true })).warn(m, ...a),
      error: (e, ...a) =>
        (channel ??= vscode.window.createOutputChannel('Acadus: PDF', { log: true })).error(
          e,
          ...a,
        ),
    } satisfies Logger);
  const settings = options.settings ?? vscodeSettings;
  const backends = options.backends ?? new CliBackendProvider(settings, log);
  const viewStates = new ViewStateStore(context.workspaceState);
  const sessions = new Set<ViewerSession>();

  let compiler: CompileController | undefined;
  let syncer: SyncController | undefined;
  const loadCompiler = async (): Promise<CompileController> => {
    if (!compiler) {
      const { CompileController } = await import('./CompileController');
      compiler = new CompileController(ctx);
      disposables.push(compiler);
    }
    return compiler;
  };
  const loadSyncer = async (): Promise<SyncController> => {
    if (!syncer) {
      const { SyncController } = await import('./SyncController');
      syncer = new SyncController(ctx, await loadCompiler());
      disposables.push(syncer);
    }
    return syncer;
  };

  const ctx: PdfContext = {
    extensionUri: context.extensionUri,
    log,
    settings,
    backends,
    viewStates,
    sessions,
    lastInverseAt: 0,
    hintDismissed: () => context.globalState.get<boolean>(HINT_KEY, false),
    dismissHint: () => void context.globalState.update(HINT_KEY, true),
    sessionsFor: (pdf) => [...sessions].filter((s) => s.matches(pdf)),
    compile: async (fsPath) => {
      await (await loadCompiler()).compile(fsPath);
    },
    forwardSyncActive: async () => {
      const { forwardSyncCommand } = await import('./sync');
      await forwardSyncCommand(ctx);
    },
    toggleFollowCaret: async () => {
      const next = !settings.followCaret();
      await settings.setFollowCaret(next);
    },
  };

  const register =
    options.registerCommand ?? ((id, handler) => vscode.commands.registerCommand(id, handler));
  const { commandHandlers } = commandTable(ctx, { loadCompiler, loadSyncer, viewStates });
  for (const [id, handler] of Object.entries(commandHandlers))
    disposables.push(register(id, handler));

  disposables.push(
    vscode.window.registerCustomEditorProvider(EDITOR_VIEW_TYPE, new PdfEditorProvider(ctx), {
      webviewOptions: { retainContextWhenHidden: false },
      supportsMultipleEditorsPerDocument: true,
    }),
    vscode.window.registerWebviewPanelSerializer(PREVIEW_VIEW_TYPE, previewSerializer(ctx)),
    installFollowCaret(ctx),
    // Tell the open viewers the setting changed so the toggle shows it.
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration('acadus.pdf.followCaret')) return;
      const value = settings.followCaret();
      for (const s of sessions) s.post({ type: 'followCaret', value });
    }),
  );

  // The preview opens beside the first `.tex` editor of a session when the setting asks for it (MAN-53).
  let autoOpened = false;
  disposables.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (autoOpened || !editor || !isTex(editor.document) || !settings.openPreviewAutomatically())
        return;
      autoOpened = true;
      void openPreview(ctx, editor, true);
    }),
  );

  // Saving a source file refreshes the banner and runs what the PDF sync mode asks for (XC-16). The listener is
  // installed on first activity: opening a viewer or running a command loads the controller.
  disposables.push(
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (doc.uri.scheme === 'file' && /\.(tex|sty)$/i.test(doc.fileName) && !syncer)
        void loadSyncer();
    }),
  );

  const api: PdfApi = {
    sessions: () => [...sessions].map((s) => s.info),
    liveSessions: () => [...sessions],
    compile: (fsPath) => ctx.compile(fsPath),
    onValuesWritten: (folder) => void loadSyncer().then((s) => s.onValuesWritten(folder)),
    compileIfPdfMissing: async (folder) => (await loadSyncer()).compileIfPdfMissing(folder),
    openPreview: (editor) => openPreview(ctx, editor),
    dispose: () => {
      void viewStates.flush();
      viewStates.dispose();
      for (const d of disposables.splice(0)) d.dispose();
      for (const s of [...sessions]) s.dispose();
    },
  };
  context.subscriptions.push(api);
  return api;
}

/** The ids of the commands `registerPdf` handles. */
export const commandIds = [
  'acadus.compile',
  'acadus.openPdfPreview',
  'acadus.syncTexForward',
  'acadus.pdf.toggleFollowCaret',
  'acadus.pdf.open',
  'acadus.pdf.showCompileLog',
  'acadus.pdf.find',
  'acadus.pdf.zoomIn',
  'acadus.pdf.zoomOut',
  'acadus.pdf.fitWidth',
  'acadus.pdf.useAsDefaultViewer',
  'acadus.pdf.resetDefaultViewer',
] as const;

type Handler = (...args: unknown[]) => unknown;

function commandTable(
  ctx: PdfContext,
  deps: {
    loadCompiler: () => Promise<CompileController>;
    loadSyncer: () => Promise<unknown>;
    viewStates: ViewStateStore;
  },
): { commandHandlers: Record<(typeof commandIds)[number], Handler> } {
  /** The viewer the user is looking at: the active panel, else the first visible one. */
  const activeSession = (): ViewerSession | undefined =>
    [...ctx.sessions].find((s) => s.panel.active) ?? [...ctx.sessions].find((s) => s.isVisible);
  const toViewer = (command: ViewerCommand): void => {
    const s = activeSession();
    if (s) s.post({ type: 'command', command });
  };
  const pdfArg = (arg: unknown): string | undefined => {
    if (arg instanceof vscode.Uri) return arg.fsPath;
    if (typeof arg === 'string') return arg;
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    if (tab instanceof vscode.TabInputCustom || tab instanceof vscode.TabInputText)
      return tab.uri.fsPath;
    return undefined;
  };
  const folderFor = (): string | undefined => {
    const editor = vscode.window.activeTextEditor;
    if (editor) return editor.document.uri.fsPath;
    const only = vscode.workspace.workspaceFolders;
    return only && only.length === 1 ? only[0]?.uri.fsPath : undefined;
  };

  return {
    commandHandlers: {
      'acadus.compile': async (...args) => {
        const target = pdfArg(args[0]) ?? folderFor();
        if (!target) {
          void vscode.window.showInformationMessage(
            'Open a .tex file or a folder with a LaTeX manuscript first.',
          );
          return;
        }
        await ctx.compile(target);
      },
      'acadus.openPdfPreview': async () => {
        await openPreview(ctx);
      },
      'acadus.syncTexForward': async () => {
        await ctx.forwardSyncActive();
      },
      'acadus.pdf.toggleFollowCaret': async () => {
        await ctx.toggleFollowCaret();
      },
      'acadus.pdf.open': async (...args) => {
        const file = pdfArg(args[0]);
        if (file)
          await vscode.commands.executeCommand(
            'vscode.openWith',
            vscode.Uri.file(file),
            EDITOR_VIEW_TYPE,
          );
      },
      'acadus.pdf.showCompileLog': async (...args) => {
        const compiler = await deps.loadCompiler();
        const file = pdfArg(args[0]) ?? folderFor();
        if (file) await compiler.showLog(file, typeof args[0] === 'string' ? args[0] : undefined);
      },
      'acadus.pdf.find': () => toViewer('find'),
      'acadus.pdf.zoomIn': () => toViewer('zoomIn'),
      'acadus.pdf.zoomOut': () => toViewer('zoomOut'),
      'acadus.pdf.fitWidth': () => toViewer('fitWidth'),
      'acadus.pdf.useAsDefaultViewer': async () => {
        const { setDefaultViewer } = await import('./defaultViewer');
        await setDefaultViewer(true);
      },
      'acadus.pdf.resetDefaultViewer': async () => {
        const { setDefaultViewer } = await import('./defaultViewer');
        await setDefaultViewer(false);
      },
    },
  };
}
