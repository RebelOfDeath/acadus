import * as vscode from 'vscode';
import type { PdfContext } from './context';
import { ForwardSyncScheduler } from './ForwardSyncScheduler';
import { isTex, resolvePdf } from './preview';
import { showForward } from './sync';

/**
 * Forward SyncTeX that follows the caret (MAN-63, XC-41). The listeners return at once while no viewer is visible,
 * so typing costs nothing beyond that check; with a viewer visible, each event only restarts a 200 ms timer.
 */
export function installFollowCaret(
  ctx: PdfContext,
): vscode.Disposable & { scheduler: ForwardSyncScheduler } {
  /** The editor of the pending request: the target is resolved against it after the debounce. */
  let pending: vscode.TextEditor | undefined;
  const scheduler = new ForwardSyncScheduler({
    now: Date.now,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    enabled: () => ctx.settings.followCaret(),
    hasVisibleViewer: () => [...ctx.sessions].some((s) => s.isVisible),
    lastInverseAt: () => ctx.lastInverseAt,
    resolveTarget: async () => {
      const editor = pending;
      if (!editor) return undefined;
      const t = await resolvePdf(ctx, editor);
      if (!t) return undefined;
      try {
        const stat = await vscode.workspace.fs.stat(vscode.Uri.file(t.pdf));
        return { pdf: t.pdf, mtime: stat.mtime };
      } catch {
        return undefined;
      }
    },
    run: (req, target) => showForward(ctx, req.texPath, req.line, target.pdf, req.isCaret),
  });
  const notify = (editor: vscode.TextEditor, isCaret: boolean): void => {
    if (!isTex(editor.document)) return;
    pending = editor;
    scheduler.notify({
      texPath: editor.document.uri.fsPath,
      line: editor.selection.active.line + 1,
      isCaret,
    });
  };
  const subs = [
    vscode.window.onDidChangeTextEditorSelection((e) => notify(e.textEditor, true)),
    vscode.window.onDidChangeTextEditorVisibleRanges((e) => notify(e.textEditor, false)),
  ];
  return {
    scheduler,
    dispose: () => {
      scheduler.dispose();
      for (const s of subs) s.dispose();
    },
  };
}
