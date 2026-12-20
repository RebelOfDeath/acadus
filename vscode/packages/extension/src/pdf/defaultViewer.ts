import * as vscode from 'vscode';
import { EDITOR_VIEW_TYPE } from './PdfEditorProvider';

/**
 * The custom editor has priority `option`, so VS Code's own handling of `.pdf` files stays the default (decision
 * L18). These two commands let a user switch every PDF to the Acadus viewer, and back, through the user setting
 * `workbench.editorAssociations`. Nothing writes it unless the user runs the command and confirms.
 */
export async function setDefaultViewer(enable: boolean): Promise<void> {
  const config = vscode.workspace.getConfiguration('workbench');
  const current = { ...(config.get<Record<string, string>>('editorAssociations') ?? {}) };
  if (enable) {
    const ok = await vscode.window.showInformationMessage(
      'Open every PDF file in the Acadus PDF viewer?',
      {
        modal: true,
        detail:
          'This sets workbench.editorAssociations for *.pdf in your user settings. Use "Acadus: Use VS Code\'s Default for PDF Files" to undo it.',
      },
      'Use Acadus Viewer',
    );
    if (!ok) return;
    current['*.pdf'] = EDITOR_VIEW_TYPE;
  } else {
    if (current['*.pdf'] !== EDITOR_VIEW_TYPE) {
      void vscode.window.showInformationMessage(
        'PDF files are not set to open in the Acadus viewer.',
      );
      return;
    }
    delete current['*.pdf'];
  }
  await config.update('editorAssociations', current, vscode.ConfigurationTarget.Global);
}
