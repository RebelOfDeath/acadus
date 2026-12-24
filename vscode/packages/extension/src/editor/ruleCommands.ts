import type * as vscode from 'vscode';
import { type LocatedRule, ruleInfo, TextRuleServiceKey } from '@acadus/core';
import { targetWorkspace } from '../commands/targets';
import { suggestWording } from '../run/rewriteFlow';
import type { AcadusShell } from '../shell/AcadusShell';

/** Accept Rule, the quick fix of a rule that needs review: `line` is the 0-based line of its comment. */
export async function acceptRuleAt(
  shell: AcadusShell,
  uri: vscode.Uri | undefined,
  line: unknown,
): Promise<void> {
  if (uri === undefined || typeof line !== 'number') return;
  const workspace = shell.workspaces.forUri(uri);
  const file = workspace?.relativeOf(uri.fsPath);
  if (!workspace || file === undefined) return;
  await workspace
    .get(TextRuleServiceKey)
    .accept((rule) => rule.file === file && rule.line === line + 1);
}

/** Suggest Wording: the quick fix of a broken rule (`line` is the 0-based line of its comment). */
export async function suggestWordingAt(
  shell: AcadusShell,
  uri: vscode.Uri | undefined,
  line: unknown,
): Promise<void> {
  if (uri === undefined || typeof line !== 'number') return;
  const workspace = shell.workspaces.forUri(uri);
  const file = workspace?.relativeOf(uri.fsPath);
  if (!workspace || file === undefined) return;
  await suggestWording(
    workspace,
    shell.notifications,
    (rule) => rule.file === file && rule.line === line + 1,
  );
}

/** Suggest Wording for every sentence whose rule is broken. */
async function suggestAll(shell: AcadusShell, argument?: unknown): Promise<void> {
  const workspace = await targetWorkspace(shell, argument);
  if (workspace) await suggestWording(workspace, shell.notifications);
}

const keyOf = (rule: LocatedRule): string =>
  `${rule.file}:${rule.line}\n${rule.canonical}\n${rule.fingerprint}`;

/**
 * Review Text Rules: every rule that is new or whose sentence changed, with the sentence it stands above. The
 * person ticks the ones that say what their sentences claim, and those are recorded as accepted.
 */
async function reviewRules(shell: AcadusShell, argument?: unknown): Promise<void> {
  const workspace = await targetWorkspace(shell, argument);
  if (!workspace) return;
  const { prompts } = shell.platform;
  const service = workspace.get(TextRuleServiceKey);
  const { rules, problem } = await service.check();
  if (problem !== undefined) {
    void prompts.notify({ level: 'warning', message: problem });
    return;
  }
  const open = rules.filter((rule) => rule.state === 'needs_review');
  if (open.length === 0) {
    void prompts.notify({
      level: 'info',
      message:
        rules.length === 0
          ? 'The manuscript has no text rules yet.'
          : 'Every text rule was reviewed.',
    });
    return;
  }
  const chosen = await prompts.pickMany(
    open.map((rule) => {
      const info = ruleInfo(rule);
      return {
        value: keyOf(rule),
        label: info.rule,
        description: `${info.file}:${info.line}`,
        detail: info.sentence ?? '',
      };
    }),
    {
      title: 'Review Text Rules',
      placeholder: 'Tick the rules that say what their sentences claim',
    },
  );
  if (chosen === undefined || chosen.length === 0) return;
  const accepted = await service.accept((rule) => chosen.includes(keyOf(rule)));
  void prompts.notify({
    level: 'info',
    message: `Accepted ${accepted.length} text rule${accepted.length === 1 ? '' : 's'}.`,
  });
}

/** The handlers of the commands that `package.json` declares for the text rules. */
export const ruleHandlers: Readonly<
  Record<string, (shell: AcadusShell, ...args: unknown[]) => unknown>
> = {
  'acadus.reviewRules': reviewRules,
  'acadus.suggestWording': suggestAll,
};
