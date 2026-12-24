import * as vscode from 'vscode';
import {
  CancelledError,
  KB_INSTALL_COMMAND,
  KnowledgeBaseError,
  isCancellation,
  runCitationCheck,
} from '@acadus/core';
import { targetWorkspace } from '../commands/targets';
import type { AcadusShell } from '../shell/AcadusShell';
import { CitationDiagnostics } from './CitationDiagnostics';
import {
  type LocatedCitationProblem,
  citationLabel,
  citationMessage,
  locateCitationProblems,
} from './citationProblems';

const TITLE = 'Check Citations';

let diagnostics: CitationDiagnostics | undefined;

function citationDiagnostics(shell: AcadusShell): CitationDiagnostics {
  if (diagnostics === undefined) {
    const created = new CitationDiagnostics();
    diagnostics = created;
    shell.context.subscriptions.push({
      dispose: () => {
        created.dispose();
        if (diagnostics === created) diagnostics = undefined;
      },
    });
  }
  return diagnostics;
}

/** The problem list: choosing one opens the `.bib` file on the line of that entry. */
async function showProblems(
  shell: AcadusShell,
  file: string,
  problems: readonly LocatedCitationProblem[],
): Promise<void> {
  const picked = await shell.platform.prompts.pick(
    problems.map((problem) => ({
      value: problem,
      label: citationLabel(problem),
      description: `line ${problem.line + 1}`,
      detail: problem.message,
    })),
    { title: 'Citation problems' },
  );
  if (picked === undefined) return;
  const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
  const position = new vscode.Position(picked.line, 0);
  await vscode.window.showTextDocument(document, {
    selection: new vscode.Range(position, position),
  });
}

/**
 * Check the citations of the manuscript's bibliography with `acadus-kb cite-check` (ACT-09): a cancellable
 * progress notification, then a summary and, when entries have problems, the list of them and entries in
 * the Problems panel. Without acadus-kb the message names the install command.
 */
async function checkCitations(shell: AcadusShell, argument?: unknown): Promise<void> {
  const workspace = await targetWorkspace(shell, argument, { allowUntracked: true });
  if (!workspace) return;
  const { prompts } = shell.platform;
  let outcome;
  try {
    outcome = await prompts.withProgress({ title: TITLE, cancellable: true }, (operation) =>
      runCitationCheck(workspace, {}, operation),
    );
  } catch (error) {
    if (error instanceof CancelledError || isCancellation(error)) return;
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof KnowledgeBaseError && message.includes(KB_INSTALL_COMMAND)) {
      const answer = await prompts.notify({
        level: 'error',
        message: `${TITLE}: ${message}`,
        actions: [{ id: 'copy', label: 'Copy Install Command' }],
      });
      if (answer === 'copy') await vscode.env.clipboard.writeText(KB_INSTALL_COMMAND);
      return;
    }
    await prompts.notify({ level: 'error', message: `${TITLE}: ${message}` });
    return;
  }
  const { file, report } = outcome;
  const bibText = (await workspace.platform.documents.readText(file).catch(() => undefined)) ?? '';
  const problems = locateCitationProblems(report, bibText);
  citationDiagnostics(shell).show(file, problems);
  const message = citationMessage(report, file.split(/[\\/]/).pop() ?? file);
  if (problems.length === 0) {
    await prompts.notify({ level: message.level, message: message.text });
    return;
  }
  void prompts
    .notify({
      level: message.level,
      message: message.text,
      actions: [{ id: 'show', label: 'Show Problems' }],
    })
    .then((answer) => (answer === 'show' ? showProblems(shell, file, problems) : undefined));
  await showProblems(shell, file, problems);
}

export const referencesHandlers = {
  'acadus.checkCitations': checkCitations,
} as const;
