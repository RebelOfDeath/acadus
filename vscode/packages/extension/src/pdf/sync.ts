import * as vscode from 'vscode';
import type { PdfContext } from './context';
import { openPreview, resolvePdf, isTex } from './preview';
import type { ViewerSession } from './ViewerSession';

/** Runs `synctex view` for a line and sends the result to every visible viewer of the PDF. True when the PDF moved. */
export async function showForward(
  ctx: PdfContext,
  texPath: string,
  line: number,
  pdf: string,
  highlight: boolean,
): Promise<boolean> {
  const sessions = (await ctx.sessionsFor(pdf)).filter((s) => s.isVisible);
  if (sessions.length === 0) return false;
  const backend = ctx.backends.forPath(pdf);
  if (!(await backend.isSyncTexAvailable())) {
    void vscode.window.setStatusBarMessage('SyncTeX: the synctex command is not on PATH', 4000);
    return false;
  }
  const loc = await backend.forward(texPath, line, pdf);
  if (!loc) return false;
  for (const s of sessions)
    s.emit('forward', {
      page: loc.page,
      x: loc.x,
      y: loc.y,
      h: loc.height,
      ...(loc.width !== undefined ? { w: loc.width } : {}),
      ...(loc.boxes !== undefined
        ? {
            boxes: loc.boxes.map((b) => ({
              page: b.page,
              x: b.x,
              y: b.y,
              w: b.width,
              h: b.height,
            })),
          }
        : {}),
      highlight,
    });
  return true;
}

/**
 * The `.tex` editor a forward search is for: the active one, else (when the command runs from the PDF toolbar and the PDF
 * has the focus) the one that was active last if it is still open, else any visible `.tex` editor.
 */
export function currentTexEditor(ctx: PdfContext): vscode.TextEditor | undefined {
  const active = vscode.window.activeTextEditor;
  if (active && isTex(active.document)) return active;
  const last = ctx.lastTexEditor;
  if (last && vscode.window.visibleTextEditors.includes(last)) return last;
  return vscode.window.visibleTextEditors.find((e) => isTex(e.document));
}

/** `Acadus: SyncTeX Forward Search`: the caret line of the `.tex` editor, opening the preview when none shows (ACT-83). */
export async function forwardSyncCommand(ctx: PdfContext): Promise<void> {
  const editor = currentTexEditor(ctx);
  if (!editor) return;
  const target = await resolvePdf(ctx, editor);
  if (!target) return;
  if (!(await ctx.sessionsFor(target.pdf)).some((s) => s.isVisible)) {
    const session: ViewerSession | undefined = await openPreview(ctx, editor);
    if (!session) return;
    await session.whenLoaded();
  }
  await showForward(
    ctx,
    editor.document.uri.fsPath,
    editor.selection.active.line + 1,
    target.pdf,
    true,
  );
}
