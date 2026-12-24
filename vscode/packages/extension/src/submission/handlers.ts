import { randomBytes } from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  CancelledError,
  KB_INSTALL_COMMAND,
  KnowledgeBaseError,
  type SubmissionReport,
  isCancellation,
  runSubmissionCheck,
  submissionVenues,
  summarizeSubmission,
} from '@acadus/core';
import { targetWorkspace } from '../commands/targets';
import type { AcadusShell } from '../shell/AcadusShell';
import { SubmissionDiagnostics } from './SubmissionDiagnostics';
import { submissionHtml } from './reportHtml';

const TITLE = 'Check Before Submission';

let diagnostics: SubmissionDiagnostics | undefined;
let panel: vscode.WebviewPanel | undefined;
let shown: SubmissionReport | undefined;

function submissionDiagnostics(shell: AcadusShell): SubmissionDiagnostics {
  if (diagnostics === undefined) {
    const created = new SubmissionDiagnostics();
    diagnostics = created;
    shell.context.subscriptions.push({
      dispose: () => {
        created.dispose();
        panel?.dispose();
        if (diagnostics === created) diagnostics = undefined;
      },
    });
  }
  return diagnostics;
}

/** Open the place of a finding: its file at its line, or the PDF for a finding on a page. */
async function openFinding(index: number): Promise<void> {
  const report = shown;
  const finding = report?.findings[index];
  if (report === undefined || finding === undefined) return;
  const file = finding.file ?? report.pdfPath;
  if (file === undefined) return;
  const uri = vscode.Uri.file(path.resolve(report.project, file));
  if (finding.line === null) {
    await vscode.commands.executeCommand('vscode.open', uri);
    return;
  }
  const position = new vscode.Position(Math.max(0, finding.line - 1), 0);
  await vscode.window.showTextDocument(uri, {
    selection: new vscode.Range(position, position),
    viewColumn: vscode.ViewColumn.One,
  });
}

function showReport(report: SubmissionReport): void {
  shown = report;
  if (panel === undefined) {
    panel = vscode.window.createWebviewPanel(
      'acadus.submissionReport',
      TITLE,
      vscode.ViewColumn.Beside,
      { enableScripts: true, localResourceRoots: [] },
    );
    panel.onDidDispose(() => (panel = undefined));
    panel.webview.onDidReceiveMessage((message: { open?: unknown }) => {
      if (typeof message?.open === 'number') void openFinding(message.open);
    });
  }
  panel.webview.html = submissionHtml(report, randomBytes(16).toString('hex'));
  panel.reveal(undefined, true);
}

/**
 * Check the manuscript against a venue's rules: choose the venue (the one whose style the manuscript loads
 * comes first), compile when the PDF is out of date, then one report with links to lines and the findings
 * in the Problems panel.
 */
async function checkBeforeSubmission(shell: AcadusShell, argument?: unknown): Promise<void> {
  const workspace = await targetWorkspace(shell, argument);
  if (!workspace) return;
  const { prompts } = shell.platform;
  try {
    const { venues, guess } = await submissionVenues(workspace);
    const picked = await prompts.pick(
      [...venues]
        .sort((a, b) => Number(b.id === guess) - Number(a.id === guess))
        .map((venue) => ({
          value: venue.id,
          label: venue.name,
          description: [
            venue.id === guess ? "the manuscript's style" : '',
            venue.old ? 'may be old' : '',
          ]
            .filter(Boolean)
            .join(', '),
        })),
      { title: 'Venue to check against' },
    );
    if (picked === undefined) return;
    await vscode.workspace.saveAll(false);
    const report = await prompts.withProgress({ title: TITLE, cancellable: true }, (operation) =>
      runSubmissionCheck(workspace, { venue: picked }, operation),
    );
    submissionDiagnostics(shell).show(report);
    showReport(report);
    void prompts.notify({
      level: report.findings.length === 0 ? 'info' : 'warning',
      message: summarizeSubmission(report),
    });
  } catch (error) {
    if (error instanceof CancelledError || isCancellation(error)) return;
    const message = error instanceof Error ? error.message : String(error);
    const install = error instanceof KnowledgeBaseError && message.includes(KB_INSTALL_COMMAND);
    const answer = await prompts.notify({
      level: 'error',
      message: `${TITLE}: ${message}`,
      ...(install ? { actions: [{ id: 'copy', label: 'Copy Install Command' }] } : {}),
    });
    if (answer === 'copy') await vscode.env.clipboard.writeText(KB_INSTALL_COMMAND);
  }
}

export const submissionHandlers = {
  'acadus.checkBeforeSubmission': checkBeforeSubmission,
} as const;
