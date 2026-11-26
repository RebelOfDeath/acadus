import * as vscode from 'vscode';
import type { Logger } from '@acadus/core';
import type { ViewerCommand } from '@acadus/webview-ui/pdf/protocol';
import type { BackendProvider, PdfContext, PdfSettings } from './context';
import { shellCommandIds, type CommandId } from './commands';
import { CliBackendProvider } from './cliBackends';
import type { CompileController } from './CompileController';
import { installFollowCaret } from './followCaret';
import type { PdfBackend, PdfBackendEvent } from './PdfBackend';
import { EDITOR_VIEW_TYPE, PdfEditorProvider } from './PdfEditorProvider';
import { PREVIEW_VIEW_TYPE, isTex, openPreview, previewSerializer } from './preview';
import type { SessionInfo, ViewerSession } from './ViewerSession';
import { ViewStateStore } from './ViewStateStore';
import { vscodeSettings } from './vscodeSettings';

const HINT_KEY = 'acadus.pdf.hintDismissed';
const INPUT_CHECK_DELAY_MS = 500;

export type Handler = (...args: unknown[]) => unknown;

/** Everything `registerPdf` takes. All of it is optional: the defaults work on their own. */
export interface PdfOptions {
  /** Where diagnostics go. Default: an `Acadus: PDF` output channel, created on first use. */
  log?: Logger;
  settings?: PdfSettings;
  /** The LaTeX services. Default: `synctex` and `latexmk` through `ProcessRunner` (`SyncTexCliBackend`). */
  backends?: BackendProvider;
  /**
   * Register `acadus.compile`, `acadus.openPdfPreview` and `acadus.syncTexForward` with `vscode.commands`. Default true.
   * The extension shell passes false: it declares and routes those three itself, and calls their handlers in
   * {@link PdfApi.handlers}. The `acadus.pdf.*` commands are always registered here.
   */
  registerShellCommands?: boolean;
}

/** What the extension shell and the integration tests can use from the viewer. */
export interface PdfApi extends vscode.Disposable {
  /** The command handlers, by command id. */
  readonly handlers: Readonly<Record<CommandId, Handler>>;
  /** The state of every open viewer. */
  sessions(): SessionInfo[];
  /** The open viewers themselves, for the tests. */
  liveSessions(): readonly ViewerSession[];
  /** Compile the manuscript of the folder that holds a path (the same as `Acadus: Compile Manuscript`). */
  compile(fsPath: string): Promise<void>;
  /** The end of a compile that the viewer did not start (automatic PDF sync, startup): result message, Problems panel. */
  reportCompileEvent(folder: string, event: PdfBackendEvent): void;
  openPreview(editor?: vscode.TextEditor): Promise<ViewerSession | undefined>;
}

/**
 * Registers the PDF viewer: the `.pdf` custom editor, the preview beside `.tex` editors and its serializer, the
 * follow-the-caret forward sync, the compile command and the triggers around it. Cheap: no process runs, no file is
 * read and no webview is created until a command or an editor needs one. The custom editor, the commands, menus,
 * keybindings and settings are declared in `contributions/pdf.json`.
 */
export function registerPdf(context: vscode.ExtensionContext, options: PdfOptions = {}): PdfApi {
  const disposables: vscode.Disposable[] = [];
  let channel: vscode.LogOutputChannel | undefined;
  const out = (): vscode.LogOutputChannel =>
    (channel ??= vscode.window.createOutputChannel('Acadus: PDF', { log: true }));
  const log: Logger = options.log ?? {
    trace: (m, ...a) => out().trace(m, ...a),
    debug: (m, ...a) => out().debug(m, ...a),
    info: (m, ...a) => out().info(m, ...a),
    warn: (m, ...a) => out().warn(m, ...a),
    error: (e, ...a) => out().error(e, ...a),
  };
  const settings = options.settings ?? vscodeSettings;
  const backends = options.backends ?? new CliBackendProvider(log);
  const viewStates = new ViewStateStore(context.workspaceState);
  const sessions = new Set<ViewerSession>();

  let compiler: CompileController | undefined;
  const loadCompiler = async (): Promise<CompileController> => {
    if (!compiler) {
      const { CompileController } = await import('./CompileController');
      compiler = new CompileController(ctx);
      disposables.push(compiler);
    }
    return compiler;
  };

  const ctx: PdfContext = {
    extensionUri: context.extensionUri,
    log,
    settings,
    backends,
    viewStates,
    sessions,
    lastInverseAt: 0,
    lastTexEditor: undefined,
    hintDismissed: () => context.globalState.get<boolean>(HINT_KEY, false),
    dismissHint: () => void context.globalState.update(HINT_KEY, true),
    sessionsFor: async (pdf) => {
      const all = [...sessions];
      const hits = await Promise.all(all.map((s) => s.matches(pdf)));
      return all.filter((_, i) => hits[i]);
    },
    compile: async (fsPath) => {
      await (await loadCompiler()).compile(fsPath);
    },
    forwardSyncActive: async () => {
      const { forwardSyncCommand } = await import('./sync');
      await forwardSyncCommand(ctx);
    },
    toggleFollowCaret: async () => {
      await settings.setFollowCaret(!settings.followCaret());
    },
  };

  const handlers = commandHandlers(ctx, loadCompiler);
  for (const [id, handler] of Object.entries(handlers)) {
    const shellOwned = (shellCommandIds as readonly string[]).includes(id);
    if (!shellOwned || options.registerShellCommands !== false)
      disposables.push(vscode.commands.registerCommand(id, handler));
  }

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
      for (const s of sessions) s.emit('followCaret', { value });
    }),
  );

  // The preview opens beside the first `.tex` editor of a session when the setting asks for it (MAN-53).
  let autoOpened = false;
  disposables.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor && isTex(editor.document)) ctx.lastTexEditor = editor;
      if (autoOpened || !editor || !isTex(editor.document) || !settings.openPreviewAutomatically())
        return;
      autoOpened = true;
      void openPreview(ctx, editor, true);
    }),
  );

  const current = vscode.window.activeTextEditor;
  if (current && isTex(current.document)) ctx.lastTexEditor = current;
  disposables.push(watchSources(ctx));

  const api: PdfApi = {
    handlers,
    sessions: () => [...sessions].map((s) => s.info),
    liveSessions: () => [...sessions],
    compile: (fsPath) => ctx.compile(fsPath),
    reportCompileEvent: (folder, event) =>
      void loadCompiler().then((c) => c.reportEvent(folder, event)),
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

/**
 * A saved `.tex` or `.sty` file changes what the PDF should be: the banner of every viewer of that folder re-checks
 * and the backend does what the PDF sync mode asks (XC-16). One check per folder, a moment after the last save.
 */
function watchSources(ctx: PdfContext): vscode.Disposable {
  const timers = new Map<PdfBackend, ReturnType<typeof setTimeout>>();
  const subscription = vscode.workspace.onDidSaveTextDocument((doc) => {
    if (doc.uri.scheme !== 'file' || !/\.(tex|sty)$/i.test(doc.fileName)) return;
    const backend = ctx.backends.forPath(doc.uri.fsPath);
    clearTimeout(timers.get(backend));
    timers.set(
      backend,
      setTimeout(() => {
        timers.delete(backend);
        for (const s of [...ctx.sessions]) {
          if (ctx.backends.forPath(s.pdfPath) === backend) void s.refreshStale();
        }
        void backend
          .inputChanged?.()
          .catch((e: unknown) =>
            ctx.log.warn(`PDF sync check failed: ${e instanceof Error ? e.message : String(e)}`),
          );
      }, INPUT_CHECK_DELAY_MS),
    );
  });
  return {
    dispose: () => {
      subscription.dispose();
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
    },
  };
}

function commandHandlers(
  ctx: PdfContext,
  loadCompiler: () => Promise<CompileController>,
): Record<CommandId, Handler> {
  /** The viewer the user is looking at: the active panel, else the first visible one. */
  const activeSession = (): ViewerSession | undefined =>
    [...ctx.sessions].find((s) => s.panel.active) ?? [...ctx.sessions].find((s) => s.isVisible);
  const toViewer = (command: ViewerCommand): void =>
    activeSession()?.emit('viewerCommand', { command });
  const pathArg = (arg: unknown): string | undefined => {
    if (arg instanceof vscode.Uri) return arg.fsPath;
    if (typeof arg === 'string') return arg;
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    if (tab instanceof vscode.TabInputCustom || tab instanceof vscode.TabInputText)
      return tab.uri.fsPath;
    return undefined;
  };
  /** What a compile is for: a PDF or file the caller names, the active editor's file, else the only folder. */
  const compileTarget = (arg: unknown): string | undefined => {
    const given = arg instanceof vscode.Uri || typeof arg === 'string' ? pathArg(arg) : undefined;
    if (given) return given;
    const editor = vscode.window.activeTextEditor;
    if (editor) return editor.document.uri.fsPath;
    const folders = vscode.workspace.workspaceFolders;
    return folders && folders.length === 1 ? folders[0]?.uri.fsPath : undefined;
  };

  return {
    'acadus.compile': async (...args) => {
      const target = compileTarget(args[0]);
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
      const file = pathArg(args[0]);
      if (file)
        await vscode.commands.executeCommand(
          'vscode.openWith',
          vscode.Uri.file(file),
          EDITOR_VIEW_TYPE,
        );
    },
    'acadus.pdf.showCompileLog': async (...args) => {
      const compiler = await loadCompiler();
      const file = compileTarget(args[0]);
      if (file)
        await compiler.showLog(
          file,
          typeof args[0] === 'string' && args[0].endsWith('.pdf') ? args[0] : undefined,
        );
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
  };
}
