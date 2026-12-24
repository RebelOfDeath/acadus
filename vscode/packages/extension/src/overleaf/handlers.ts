import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  OverleafSyncServiceKey,
  type OverleafSyncResult,
  overleafPushBlockedMessage,
  ProvenanceGraphServiceKey,
  SetupServiceKey,
} from '@acadus/core';
import { notAvailableMessage } from '../commands/CommandRegistry';
import { targetWorkspace } from '../commands/targets';
import type { AcadusShell } from '../shell/AcadusShell';
import { failureText, pullSummary, pushSummary } from './summary';

async function rebuildGraph(workspace: AcadusWorkspace): Promise<void> {
  await workspace.tryGet(ProvenanceGraphServiceKey)?.rebuild();
}

async function service(shell: AcadusShell, argument: unknown, title: string) {
  // The one connected folder of the window, else the usual choice.
  const connected = shell.workspaces
    .listAll()
    .filter((each) => each.tryGet(OverleafSyncServiceKey)?.isConfigured() === true);
  const workspace =
    argument === undefined && connected.length === 1
      ? connected[0]
      : await targetWorkspace(shell, argument, { allowUntracked: true });
  if (!workspace) return undefined;
  const overleaf = workspace.tryGet(OverleafSyncServiceKey);
  if (!overleaf) {
    await shell.platform.prompts.notify({ level: 'info', message: notAvailableMessage(title) });
    return undefined;
  }
  if (!overleaf.isConfigured()) {
    void shell.notifications.overleafNotConnected();
    return undefined;
  }
  return { workspace, overleaf };
}

function failed(shell: AcadusShell, result: OverleafSyncResult): void {
  void shell.platform.prompts.notify({
    level: 'error',
    message: 'Overleaf sync failed',
    detail: failureText(result),
  });
}

/**
 * Before a manuscript folder was ever chosen, take the one that holds the root document, so the sync works in a
 * folder that is no Acadus project. When that is the project folder itself, everything in it would go to Overleaf,
 * so the person decides. Resolves with false when they decline.
 */
async function useFoundManuscript(
  shell: AcadusShell,
  workspace: AcadusWorkspace,
): Promise<boolean> {
  const { settings, fs } = workspace.platform;
  if (settings.inspect('acadus.manuscript.root').workspace !== undefined) return true;
  const root = settings.get('acadus.manuscript.root').trim() || 'paper/';
  if ((await fs.stat(workspace.resolve(...root.split('/').filter(Boolean)))) !== undefined)
    return true;
  const found = await workspace.get(SetupServiceKey).findManuscript();
  if (!found) return true;
  if (found.root === '.') {
    const agreed = await shell.platform.prompts.confirm({
      title: 'Sync the whole project folder?',
      message: `${found.document} is in the project folder itself, so a push sends every file of this folder to Overleaf. To send the manuscript only, move it into a folder first.`,
      level: 'danger',
      confirmLabel: 'Sync Everything',
    });
    if (!agreed) return false;
  }
  await settings.update('acadus.manuscript.root', `${found.root}/`, 'workspace');
  return true;
}

/** Connect the folder to an Overleaf project (ACT-25). The token goes to the keychain, never to a setting. */
async function connect(shell: AcadusShell, argument?: unknown): Promise<void> {
  const workspace = await targetWorkspace(shell, argument, { allowUntracked: true });
  if (!workspace) return;
  const overleaf = workspace.tryGet(OverleafSyncServiceKey);
  const { prompts } = shell.platform;
  if (!overleaf) {
    await prompts.notify({
      level: 'info',
      message: notAvailableMessage('Acadus: Connect to Overleaf'),
    });
    return;
  }
  const url = await prompts.input({
    title: 'Connect to Overleaf',
    prompt: "The project's git URL or id (Overleaf menu, Git).",
    value: overleaf.remoteUrl(),
    validate: (text) => (text.trim() === '' ? 'Enter the git URL or the project id.' : undefined),
  });
  if (url === undefined) return;
  if (!(await useFoundManuscript(shell, workspace))) return;
  // A token that is already stored, or part of the link, is used without a question.
  let token: string | undefined = '';
  if (!(await overleaf.hasTokenFor(url))) {
    token = await prompts.input({
      title: 'Overleaf git token',
      prompt:
        'Overleaf menu, Git, or Account settings. Stored in the system keychain. It can stay empty for now.',
      password: true,
    });
    if (token === undefined) return;
  }
  try {
    const connection = await overleaf.connect(url, token);
    void prompts.notify({
      level: 'info',
      message: 'Connected to Overleaf',
      detail: connection.tokenStored
        ? `${connection.remoteUrl}\nIt syncs with the folder ${connection.syncRoot === '' ? 'of the project' : connection.syncRoot}.`
        : `${connection.remoteUrl}\nNo token is stored yet. Pull and push need one.`,
    });
  } catch (error) {
    void prompts.notify({
      level: 'error',
      message: 'Connecting to Overleaf failed',
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Pull from Overleaf (ACT-26, OVL-14). Files that changed on both sides go to the review, one batch for all
 * of them; the result is summarised, and the graph is rebuilt after a successful pull.
 */
async function pull(shell: AcadusShell, argument?: unknown): Promise<void> {
  const found = await service(shell, argument, 'Acadus: Pull from Overleaf');
  if (!found) return;
  const { workspace, overleaf } = found;
  const { prompts } = shell.platform;
  const result = await prompts.withProgress(
    { title: 'Pull from Overleaf', cancellable: true },
    (operation) => overleaf.pull(operation),
  );
  if (!result.success) return failed(shell, result);
  let reviewed = 0;
  let unresolved = false;
  if (result.conflicts.length > 0) {
    const refused = await overleaf.reviewConflicts(result.conflicts);
    if (refused === undefined) unresolved = true;
    else reviewed = result.conflicts.length - refused.length;
  }
  void prompts.notify({
    level: 'info',
    message: 'Overleaf sync',
    detail:
      pullSummary(result.changedFiles.length, reviewed) +
      (unresolved
        ? ' The conflicts are still open; run Acadus: Pull from Overleaf again to review them.'
        : ''),
  });
  await rebuildGraph(workspace);
}

/**
 * Push to Overleaf (ACT-27, OVL-15). A push that finds files changed on both sides sends nothing (OVL-11,
 * decision L1): the notification names them and offers the Pull command, which opens the review.
 */
async function push(shell: AcadusShell, argument?: unknown): Promise<void> {
  const found = await service(shell, argument, 'Acadus: Push to Overleaf');
  if (!found) return;
  const { workspace, overleaf } = found;
  const { prompts } = shell.platform;
  const result = await prompts.withProgress(
    { title: 'Push to Overleaf', cancellable: true },
    (operation) => overleaf.push(operation),
  );
  if (!result.success) return failed(shell, result);
  if (result.conflicts.length > 0) {
    void prompts
      .notify({
        level: 'warning',
        message: 'Push to Overleaf was blocked',
        detail: overleafPushBlockedMessage(result.conflicts),
        actions: [{ id: 'pull', label: 'Pull from Overleaf' }],
      })
      .then(async (answer) => {
        if (answer === 'pull')
          await shell.commands.run('acadus.pullFromOverleaf', [vscode.Uri.file(workspace.root)]);
      });
    return;
  }
  void prompts.notify({ level: 'info', message: 'Overleaf sync', detail: pushSummary(result) });
  await rebuildGraph(workspace);
}

export const overleafHandlers = {
  'acadus.connectOverleaf': connect,
  'acadus.pullFromOverleaf': pull,
  'acadus.pushToOverleaf': push,
} as const;
