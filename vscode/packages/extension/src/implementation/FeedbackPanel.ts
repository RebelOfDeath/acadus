import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { Plan, ProposalDraft } from '@acadus/core';
import { makeNonce, pageHtml } from '../views/html';
import type { AcadusShell } from '../shell/AcadusShell';
import { FeedbackController } from './feedbackController';

/**
 * Shows the feedback form in an editor tab and resolves with the drafts the person kept, or `undefined` when the
 * tab was closed or the person cancelled. The form keeps what was typed while the tab is hidden.
 */
export function showFeedbackForm(
  shell: AcadusShell,
  plan: Plan,
  drafts: readonly ProposalDraft[],
): Promise<ProposalDraft[] | undefined> {
  return new Promise((resolve) => {
    const root = vscode.Uri.joinPath(shell.context.extensionUri, 'media', 'webview');
    const panel = vscode.window.createWebviewPanel(
      'acadus.feedback',
      'Feed what was learned back to the idea',
      { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [root] },
    );
    panel.webview.html = pageHtml({
      cspSource: panel.webview.cspSource,
      nonce: makeNonce((n) => randomBytes(n)),
      scriptUri: panel.webview
        .asWebviewUri(vscode.Uri.joinPath(root, 'feedback', 'feedback.entry.js'))
        .toString(),
      styleUri: panel.webview
        .asWebviewUri(vscode.Uri.joinPath(root, 'feedback', 'feedback.entry.css'))
        .toString(),
      title: 'Feed what was learned back to the idea',
    });
    const controller = new FeedbackController(
      panel.webview,
      {
        log: shell.log,
        execute: (id, args) => vscode.commands.executeCommand(id, ...args),
      },
      plan,
      drafts,
      (chosen) => {
        resolve(chosen);
        panel.dispose();
      },
    ).start();
    panel.onDidDispose(() => controller.dispose());
  });
}
