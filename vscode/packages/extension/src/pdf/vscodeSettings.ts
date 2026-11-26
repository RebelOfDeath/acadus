import * as vscode from 'vscode';
import type { PdfSettings } from './context';

const uriOf = (folder: string): vscode.Uri => vscode.Uri.file(folder);

/** {@link PdfSettings} over VS Code configuration: `acadus.pdf.*` and the `acadus.latex.*` keys of the folder. */
export const vscodeSettings: PdfSettings = {
  followCaret: () =>
    vscode.workspace.getConfiguration('acadus.pdf').get<boolean>('followCaret', true),
  setFollowCaret: (value) =>
    Promise.resolve(
      vscode.workspace
        .getConfiguration('acadus.pdf')
        .update('followCaret', value, vscode.ConfigurationTarget.Global),
    ),
  openPreviewAutomatically: () =>
    vscode.workspace.getConfiguration('acadus.pdf').get<boolean>('openPreviewAutomatically', false),
  pdfSyncMode: (folder) => {
    const v = vscode.workspace
      .getConfiguration('acadus.latex', uriOf(folder))
      .get<string>('pdfSync', 'notify');
    return v === 'off' || v === 'auto' ? v : 'notify';
  },
  setPdfSyncMode: (folder, mode) =>
    Promise.resolve(
      vscode.workspace
        .getConfiguration('acadus.latex', uriOf(folder))
        .update('pdfSync', mode, vscode.ConfigurationTarget.WorkspaceFolder),
    ),
  engine: (folder) =>
    vscode.workspace
      .getConfiguration('acadus.latex', uriOf(folder))
      .get<string>('engine', 'latexmk'),
  rootDocument: (folder) =>
    vscode.workspace
      .getConfiguration('acadus.latex', uriOf(folder))
      .get<string>('rootDocument', ''),
  timeoutSeconds: (folder) => {
    const v = vscode.workspace
      .getConfiguration('acadus', uriOf(folder))
      .get<number>('executionTimeout', 600);
    return Number.isFinite(v) && v > 0 ? v : 600;
  },
};
