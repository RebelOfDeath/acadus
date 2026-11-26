import * as vscode from 'vscode';
import type { PdfSettings } from './context';

/** {@link PdfSettings} over VS Code configuration: the `acadus.pdf.*` settings. */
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
};
