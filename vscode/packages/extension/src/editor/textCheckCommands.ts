import type * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  type Operation,
  TextCheckServiceKey,
  type TextFinding,
} from '@acadus/core';
import { targetWorkspace } from '../commands/targets';
import type { AcadusShell } from '../shell/AcadusShell';

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** Broken claims first, since the text is wrong there now; then the order of the text. */
function byUrgency(findings: readonly TextFinding[]): TextFinding[] {
  const rank = (finding: TextFinding): number => (finding.state === 'broken' ? 0 : 1);
  return [...findings].sort((a, b) => rank(a) - rank(b));
}

/**
 * Show the proposed rules with their sentences. The ticked ones are written above their sentences and count as
 * accepted, the others are not proposed again, and closing the list decides nothing. Claims that no rule can state
 * follow as one warning.
 */
export async function reviewFindings(
  shell: AcadusShell,
  workspace: AcadusWorkspace,
  findings: readonly TextFinding[],
): Promise<void> {
  const { prompts } = shell.platform;
  const service = workspace.get(TextCheckServiceKey);
  const rules = byUrgency(findings.filter((finding) => finding.rule !== ''));
  if (rules.length > 0) {
    const chosen = await prompts.pickMany(
      rules.map((finding) => ({
        value: finding.id,
        label: finding.state === 'broken' ? `$(warning) ${finding.rule}` : finding.rule,
        description:
          finding.state === 'broken'
            ? `does not hold: ${finding.values}`
            : `${finding.file}:${finding.line}`,
        detail: finding.sentence,
      })),
      {
        title: 'Proposed Text Rules',
        placeholder:
          'Tick the rules that say what their sentences claim. The others are not proposed again.',
      },
    );
    if (chosen === undefined) return;
    const ticked = rules.filter((finding) => chosen.includes(finding.id));
    const { applied, skipped } = await service.apply(ticked);
    await service.dismiss(rules.filter((finding) => !chosen.includes(finding.id)));
    const reasons = [...new Set(skipped.map((s) => s.reason))].join(' ');
    if (ticked.length > 0) {
      const added = `Added ${plural(applied.length, 'text rule')}.`;
      void prompts.notify({
        level: skipped.length > 0 ? 'warning' : 'info',
        message: skipped.length > 0 ? `${added} ${skipped.length} skipped. ${reasons}` : added,
      });
    }
  }
  const bare = findings.filter((finding) => finding.rule === '');
  if (bare.length > 0) {
    void shell.notifications
      .claimsDoubted(workspace.root, bare, () => service.dismiss(bare))
      .catch(() => undefined);
  }
}

/** Run a check with progress and report what went wrong. `undefined` when the check could not run. */
async function check(
  shell: AcadusShell,
  workspace: AcadusWorkspace,
  file: string | undefined,
): Promise<readonly TextFinding[] | undefined> {
  const { prompts } = shell.platform;
  const run = (operation: Operation) =>
    workspace.get(TextCheckServiceKey).check(file === undefined ? {} : { file }, operation);
  try {
    const report = await prompts.withProgress(
      { title: 'Checking text', cancellable: true, location: 'notification' },
      run,
    );
    if (report.failures.length > 0) {
      void prompts.notify({
        level: 'error',
        message: 'Some paragraphs could not be read',
        detail: report.failures.join('\n'),
      });
    } else if (report.findings.length === 0) {
      void prompts.notify({
        level: 'info',
        message:
          report.paragraphs === 0
            ? 'No paragraph uses a tracked value.'
            : 'Every claim that Check Text found has a rule or was turned down.',
      });
    }
    return report.findings;
  } catch (error) {
    void prompts.notify({
      level: 'error',
      message: 'The text could not be checked',
      detail: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}

/** Check Text: the file of the button or the whole manuscript. */
async function checkText(shell: AcadusShell, argument?: unknown): Promise<void> {
  const uri = argument as Partial<vscode.Uri> | undefined;
  const path = typeof uri?.fsPath === 'string' ? uri.fsPath : undefined;
  const workspace = await targetWorkspace(shell, argument);
  if (!workspace) return;
  const file = path?.toLowerCase().endsWith('.tex') ? workspace.relativeOf(path) : undefined;
  const findings = await check(shell, workspace, file);
  if (findings !== undefined && findings.length > 0) {
    await reviewFindings(shell, workspace, findings);
  }
}

export const textCheckHandlers: Readonly<
  Record<string, (shell: AcadusShell, ...args: unknown[]) => unknown>
> = {
  'acadus.checkText': checkText,
};
