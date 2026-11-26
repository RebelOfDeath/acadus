import { execFile } from 'node:child_process';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { runScenarioFromEnv } from './bench';
import type { ViewState } from './protocol';
import { Registry, norm } from './registry';
import { ViewerSession } from './session';
import { pdfFor, resolveRoot } from './texRoot';

export const EDITOR_VIEW_TYPE = 'acadusSpike.pdfViewer';
export const PREVIEW_VIEW_TYPE = 'acadusSpike.preview';

const isTex = (d: vscode.TextDocument): boolean => d.languageId === 'latex' || d.languageId === 'tex' || d.fileName.endsWith('.tex');

class PdfDocument implements vscode.CustomDocument {
  constructor(readonly uri: vscode.Uri) {}
  dispose(): void {}
}

class PdfEditorProvider implements vscode.CustomReadonlyEditorProvider<PdfDocument> {
  constructor(private readonly registry: Registry) {}
  openCustomDocument(uri: vscode.Uri): PdfDocument {
    return new PdfDocument(uri);
  }
  resolveCustomEditor(document: PdfDocument, panel: vscode.WebviewPanel): void {
    new ViewerSession(this.registry, panel, document.uri, 'editor');
  }
}

export function activate(ctx: vscode.ExtensionContext): void {
  const registry = new Registry(ctx);
  const cfg = vscode.workspace.getConfiguration('acadusSpike');
  const retain = process.env['ACADUS_SPIKE_RETAIN'] !== undefined ? process.env['ACADUS_SPIKE_RETAIN'] === '1' : cfg.get<boolean>('retainContextWhenHidden', false);
  registry.event('activate', { retain });

  ctx.subscriptions.push(
    registry.output,
    vscode.window.registerCustomEditorProvider(EDITOR_VIEW_TYPE, new PdfEditorProvider(registry), {
      webviewOptions: { retainContextWhenHidden: retain },
      supportsMultipleEditorsPerDocument: true,
    }),
    vscode.window.registerWebviewPanelSerializer(PREVIEW_VIEW_TYPE, {
      deserializeWebviewPanel(panel: vscode.WebviewPanel, state: unknown): Promise<void> {
        const s = state as ViewState | undefined;
        if (s?.pdf) new ViewerSession(registry, panel, vscode.Uri.file(s.pdf), 'preview', s);
        else panel.dispose();
        return Promise.resolve();
      },
    }),
    vscode.commands.registerCommand('acadusSpike.openPreview', () => openPreview(registry, retain)),
    vscode.commands.registerCommand('acadusSpike.forwardSync', () => forwardSyncCommand(registry, retain)),
    vscode.commands.registerCommand('acadusSpike.toggleFollowCursor', async () => {
      const next = !registry.followCursor();
      await vscode.workspace.getConfiguration('acadusSpike').update('followCursor', next, vscode.ConfigurationTarget.Global);
      for (const s of registry.sessions) s.post({ type: 'followCursor', value: next });
    }),
    vscode.commands.registerCommand('acadusSpike.compile', () => compile(registry)),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('acadusSpike.followCursor')) {
        const v = registry.followCursor();
        for (const s of registry.sessions) s.post({ type: 'followCursor', value: v });
      }
    }),
  );
  installFollowCursor(ctx, registry);
  void runScenarioFromEnv(registry, retain);
}

export function deactivate(): void {}

// ---------------------------------------------------------------- preview beside the editor

async function currentTex(): Promise<{ editor: vscode.TextEditor; root: string; pdf: string } | undefined> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !isTex(editor.document)) return undefined;
  const root = await resolveRoot(editor.document.uri.fsPath, editor.document.getText());
  if (!root) return undefined;
  return { editor, root, pdf: pdfFor(root) };
}

export async function openPreview(registry: Registry, retain: boolean, texEditor?: vscode.TextEditor): Promise<ViewerSession | undefined> {
  const editor = texEditor ?? vscode.window.activeTextEditor;
  if (!editor || !isTex(editor.document)) {
    void vscode.window.showInformationMessage('Open a .tex file first.');
    return undefined;
  }
  const root = await resolveRoot(editor.document.uri.fsPath, editor.document.getText());
  if (!root) {
    void vscode.window.showWarningMessage('No root document found. Add a % !TEX root comment or a \\documentclass.');
    return undefined;
  }
  const pdf = pdfFor(root);
  const existing = registry.sessionsFor(pdf).find((s) => s.kind === 'preview');
  if (existing) {
    existing.panel.reveal(existing.panel.viewColumn, true);
    return existing;
  }
  const panel = vscode.window.createWebviewPanel(
    PREVIEW_VIEW_TYPE,
    `Preview ${path.basename(root)}`,
    { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
    { enableScripts: true, retainContextWhenHidden: retain },
  );
  return new ViewerSession(registry, panel, vscode.Uri.file(pdf), 'preview');
}

// ---------------------------------------------------------------- forward SyncTeX

let forwardSeq = 0;

/** Runs `synctex view` for a line and sends the result to every visible session of the PDF. */
export async function forwardSync(registry: Registry, texPath: string, line: number, pdf: string, highlight: boolean): Promise<boolean> {
  const sessions = registry.sessionsFor(pdf).filter((s) => s.isVisible);
  if (sessions.length === 0) return false;
  if (!(await registry.synctex.isAvailable())) {
    void vscode.window.setStatusBarMessage('SyncTeX: the synctex command is not on PATH', 4000);
    return false;
  }
  const seq = ++forwardSeq;
  const t0 = Date.now();
  const loc = await registry.synctex.forward(texPath, line, pdf);
  registry.event('forward', { line, ms: Date.now() - t0, loc });
  if (!loc || seq !== forwardSeq) return false;
  for (const s of sessions) s.post({ type: 'forward', page: loc.page, x: loc.x, y: loc.y, h: loc.height, ...(loc.width !== undefined ? { w: loc.width } : {}), highlight });
  return true;
}

async function forwardSyncCommand(registry: Registry, retain: boolean): Promise<void> {
  const cur = await currentTex();
  if (!cur) return;
  let sessions = registry.sessionsFor(cur.pdf).filter((s) => s.isVisible);
  if (sessions.length === 0) {
    const s = await openPreview(registry, retain, cur.editor);
    if (!s) return;
    await s.whenLoaded();
    sessions = [s];
  }
  const line = cur.editor.selection.active.line + 1;
  await forwardSync(registry, cur.editor.document.uri.fsPath, line, cur.pdf, true);
}

/** Follow-the-cursor mode: debounced, skips a line it has just synced, ignores the caret move an inverse jump causes. */
function installFollowCursor(ctx: vscode.ExtensionContext, registry: Registry): void {
  let timer: NodeJS.Timeout | undefined;
  let lastSynced: { line: number; pdf: string; mtime: number } | undefined;
  /** Time of the last caret move: a visible-range change right after it is the editor revealing the caret, not scrolling. */
  let lastCaretAt = 0;
  const cache = new Map<string, { root: string | null; stamp: string }>();

  // The plugin always syncs the caret line, for caret moves and for scrolling alike (AcadusLaTeXEditorWithPreview.scheduleSync),
  // although docs/manuscript.md says scrolling follows the line at the middle of the view. This follows the code.
  const schedule = (editor: vscode.TextEditor, isCaret: boolean): void => {
    if (!registry.followCursor() || !isTex(editor.document)) return;
    if (Date.now() - registry.lastInverseAt < 700) return;
    // Cheap pre-check before spawning anything: is a preview visible at all?
    if (![...registry.sessions].some((s) => s.isVisible)) return;
    if (isCaret) lastCaretAt = Date.now();
    else if (Date.now() - lastCaretAt < 100) return;
    const line = editor.selection.active.line + 1;
    clearTimeout(timer);
    timer = setTimeout(() => {
      void (async () => {
        const doc = editor.document;
        const stamp = `${doc.version}`;
        let entry = cache.get(doc.uri.fsPath);
        if (!entry || entry.stamp !== stamp) {
          entry = { root: await resolveRoot(doc.uri.fsPath, doc.getText()), stamp };
          cache.set(doc.uri.fsPath, entry);
        }
        if (!entry.root) return;
        const pdf = pdfFor(entry.root);
        let mtime = 0;
        try {
          mtime = (await vscode.workspace.fs.stat(vscode.Uri.file(pdf))).mtime;
        } catch {
          return;
        }
        const synced = { line, pdf: norm(pdf), mtime };
        // A scroll event for a line that was just synced runs no process and moves nothing.
        if (!isCaret && lastSynced && lastSynced.line === synced.line && lastSynced.pdf === synced.pdf && lastSynced.mtime === synced.mtime) return;
        if (await forwardSync(registry, doc.uri.fsPath, line, pdf, isCaret)) lastSynced = synced;
      })();
    }, 200);
  };

  ctx.subscriptions.push(
    vscode.window.onDidChangeTextEditorSelection((e) => schedule(e.textEditor, true)),
    vscode.window.onDidChangeTextEditorVisibleRanges((e) => schedule(e.textEditor, false)),
    { dispose: () => clearTimeout(timer) },
  );
}

// ---------------------------------------------------------------- compile

export async function compile(registry: Registry): Promise<boolean> {
  const cur = await currentTex();
  if (!cur) return false;
  const cwd = path.dirname(cur.root);
  const sessions = registry.sessionsFor(cur.pdf);
  return vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: 'latexmk' }, async () => {
    const t0 = Date.now();
    const result = await new Promise<{ ok: boolean; log: string }>((resolve) => {
      execFile(
        'latexmk',
        ['-pdf', '-interaction=nonstopmode', '-synctex=1', path.basename(cur.root)],
        { cwd, timeout: 120_000, maxBuffer: 16 * 1024 * 1024 },
        (err, stdout, stderr) => resolve({ ok: !err, log: `${stdout}\n${stderr}`.trim() }),
      );
    });
    registry.event('compile', { ok: result.ok, ms: Date.now() - t0 });
    for (const s of sessions) {
      if (result.ok) s.showStatus('clear', '');
      else s.showStatus('error', 'LaTeX compilation failed', result.log.split('\n').slice(-60).join('\n'));
    }
    return result.ok;
  });
}
