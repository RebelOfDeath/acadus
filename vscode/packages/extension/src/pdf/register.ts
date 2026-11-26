import * as vscode from 'vscode';
import type { Logger } from '@acadus/core';
import type { ViewerCommand } from '@acadus/webview-ui/pdf/protocol';
import { type CommandId, shellCommandIds } from './commands';
import { CliBackendProvider } from './cliBackends';
import type { BackendProvider, PdfContext, PdfSettings } from './context';
import { installFollowCaret } from './followCaret';
import type { PdfBackend } from './PdfBackend';
import { EDITOR_VIEW_TYPE, PdfEditorProvider } from './PdfEditorProvider';
import { PREVIEW_VIEW_TYPE, isTex, openPreview, previewSerializer } from './preview';
import type { SessionInfo, ViewerSession } from './ViewerSession';
import { ViewStateStore } from './ViewStateStore';
import { vscodeSettings } from './vscodeSettings';

const HINT_KEY = 'acadus.pdf.hintDismissed';
const SOURCE_CHECK_DELAY_MS = 300;

export type Handler = (...args: unknown[]) => unknown;

/** Everything `registerPdf` takes. All of it is optional: the defaults work on their own. */
export interface PdfOptions {
  /** Where diagnostics go. Default: an `Acadus: PDF` output channel, created on first use. */
  log?: Logger;
  settings?: PdfSettings;
  /** The LaTeX services. Default: `synctex` and `latexmk` through `ProcessRunner` (`SyncTexCliBackend`). */
  backends?: BackendProvider;
  /**
   * Register `acadus.openPdfPreview` and `acadus.syncTexForward` with `vscode.commands`. Default true. The extension
   * shell passes false: it declares and routes those two itself, and calls their handlers in {@link PdfApi.handlers}.
   * The `acadus.pdf.*` commands are always registered here.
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
  openPreview(editor?: vscode.TextEditor): Promise<ViewerSession | undefined>;
  /** Whether a viewer of this PDF (a preview or the editor) is visible. */
  hasVisibleViewer(pdfPath: string): Promise<boolean>;
}

/**
 * Registers the PDF viewer: the `.pdf` custom editor, the preview beside `.tex` editors and its serializer, the
 * follow-the-caret forward sync, and the commands. Cheap: no process runs, no file is read and no webview is created
 * until a command or an editor needs one. The custom editor, the commands, menus, keybindings and settings are
 * declared in `contributions/pdf.json`. Compiling is not part of it: `acadus.compile` belongs to the shell, and the
 * viewer only listens to what a compile does to the PDF.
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
    forwardSyncActive: async () => {
      const { forwardSyncCommand } = await import('./sync');
      await forwardSyncCommand(ctx);
    },
    toggleFollowCaret: async () => {
      await settings.setFollowCaret(!settings.followCaret());
    },
  };

  const handlers = commandHandlers(ctx);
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
    openPreview: (editor) => openPreview(ctx, editor),
    hasVisibleViewer: async (pdfPath) => (await ctx.sessionsFor(pdfPath)).some((s) => s.isVisible),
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
 * A saved `.tex` or `.sty` file can make the PDF out of date: the banner of every viewer of that folder checks again a
 * moment after the last save. What the PDF sync mode does about it (XC-16) is C3's service, which the shell's change
 * processor calls.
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
      }, SOURCE_CHECK_DELAY_MS),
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

function commandHandlers(ctx: PdfContext): Record<CommandId, Handler> {
  /** The viewer the user is looking at: the active panel, else the first visible one. */
  const activeSession = (): ViewerSession | undefined =>
    [...ctx.sessions].find((s) => s.panel.active) ?? [...ctx.sessions].find((s) => s.isVisible);
  const toViewer = (command: ViewerCommand): void =>
    activeSession()?.emit('viewerCommand', { command });
  const pathOf = (arg: unknown): string | undefined => {
    if (arg instanceof vscode.Uri) return arg.fsPath;
    if (typeof arg === 'string' && arg.length > 0) return arg;
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    if (tab instanceof vscode.TabInputCustom || tab instanceof vscode.TabInputText)
      return tab.uri.fsPath;
    return undefined;
  };

  return {
    'acadus.openPdfPreview': async (...args) => {
      // The result notification of a compile passes the PDF's path: that opens the PDF itself, in the viewer.
      const given = args[0];
      if (
        (given instanceof vscode.Uri && /\.pdf$/i.test(given.fsPath)) ||
        (typeof given === 'string' && /\.pdf$/i.test(given))
      ) {
        await vscode.commands.executeCommand(
          'vscode.openWith',
          given instanceof vscode.Uri ? given : vscode.Uri.file(given),
          EDITOR_VIEW_TYPE,
          vscode.ViewColumn.Beside,
        );
        return;
      }
      await openPreview(ctx);
    },
    'acadus.syncTexForward': async () => {
      await ctx.forwardSyncActive();
    },
    'acadus.pdf.toggleFollowCaret': async () => {
      await ctx.toggleFollowCaret();
    },
    'acadus.pdf.open': async (...args) => {
      const file = pathOf(args[0]);
      if (file)
        await vscode.commands.executeCommand(
          'vscode.openWith',
          vscode.Uri.file(file),
          EDITOR_VIEW_TYPE,
        );
    },
    'acadus.pdf.showCompileLog': async (...args) => {
      const { showCompileLog } = await import('./compileLog');
      await showCompileLog(ctx, pathOf(args[0]));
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
    /** The state of the open viewers, for diagnostics and the integration tests. */
    'acadus.pdf.sessions': () => [...ctx.sessions].map((s) => s.info),
  };
}
