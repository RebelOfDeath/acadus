import * as vscode from 'vscode';
import { ArsAdapterKey } from '@acadus/core';
import { notAvailableMessage } from '../commands/CommandRegistry';
import { targetWorkspace } from '../commands/targets';
import type { AcadusShell } from '../shell/AcadusShell';
import { ARS_LICENSE_NOTICE, citationMessage } from './citationMessage';

const TITLE = 'Check Citations (ARS)';

/**
 * Check the citations of the manuscript's bibliography with ARS (ACT-09). The result is a modal, since the
 * list of unresolved keys has to be read in full.
 */
async function checkCitations(shell: AcadusShell, argument?: unknown): Promise<void> {
  const workspace = await targetWorkspace(shell, argument);
  if (!workspace) return;
  const ars = workspace.tryGet(ArsAdapterKey);
  const { prompts } = shell.platform;
  if (!ars) {
    await prompts.notify({ level: 'info', message: notAvailableMessage(`Acadus: ${TITLE}`) });
    return;
  }
  if (!ars.isConfigured()) {
    await vscode.window.showInformationMessage(TITLE, {
      modal: true,
      detail: ARS_LICENSE_NOTICE,
    });
    return;
  }
  const report = await prompts.withProgress({ title: TITLE, cancellable: true }, (operation) =>
    ars.checkProjectCitations(operation),
  );
  const message = citationMessage(report);
  const show =
    message.level === 'warning'
      ? vscode.window.showWarningMessage
      : vscode.window.showInformationMessage;
  await show(TITLE, { modal: true, detail: message.text });
}

export const referencesHandlers = {
  'acadus.checkCitations': checkCitations,
} as const;
