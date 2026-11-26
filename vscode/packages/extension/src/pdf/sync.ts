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
    s.post({
      type: 'forward',
      page: loc.page,
      x: loc.x,
      y: loc.y,
      h: loc.height,
      ...(loc.width !== undefined ? { w: loc.width } : {}),
      highlight,
    });
  return true;
}

/** `Acadus: SyncTeX Forward Search`: the caret line of the active `.tex` editor, opening the preview when none shows (ACT-83). */
export async function forwardSyncCommand(ctx: PdfContext): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !isTex(editor.document)) return;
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
