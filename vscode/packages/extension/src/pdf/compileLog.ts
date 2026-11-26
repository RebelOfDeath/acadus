import * as vscode from 'vscode';
import type { PdfContext } from './context';

/**
 * `Show log` of the viewer's compile error card: the `.log` TeX wrote next to the PDF. Without one the card's own text is
 * all there is, and the Output channel of the viewer opens.
 */
export async function showCompileLog(ctx: PdfContext, pdfPath: string | undefined): Promise<void> {
  const log = pdfPath?.replace(/\.pdf$/i, '.log');
  if (log && log !== pdfPath) {
    try {
      await vscode.window.showTextDocument(vscode.Uri.file(log), { preview: true });
      return;
    } catch {
      /* the log does not exist */
    }
  }
  ctx.log.warn('There is no compile log to show.');
  void vscode.window.showInformationMessage('There is no LaTeX log next to this PDF yet.');
}
