import * as vscode from 'vscode';
import { ProvenanceGraphServiceKey, SecretKeys } from '@acadus/core';
import { ABOUT, aboutText, latexInstallUrl, urlFor, urlForView } from '../../help/docs';
import { VIEW_IDS } from '../../contributes/menus';
import type { AcadusShell } from '../../shell/AcadusShell';
import { notAvailableMessage } from '../CommandRegistry';
import { targetWorkspace } from '../targets';

/** The extension's id, `<publisher>.<name>`, for the settings filter and the walkthrough. */
function extensionId(shell: AcadusShell): string {
  return shell.context.extension.id;
}

async function openSettings(shell: AcadusShell, query?: unknown): Promise<void> {
  const filter =
    typeof query === 'string' && query.length > 0 ? query : `@ext:${extensionId(shell)}`;
  await vscode.commands.executeCommand('workbench.action.openSettings', filter);
}

async function openDocs(_shell: AcadusShell, topic?: unknown): Promise<void> {
  await vscode.env.openExternal(
    vscode.Uri.parse(urlFor(typeof topic === 'string' ? topic : undefined)),
  );
}

/** Open the page of a view: the argument is a view id, or the view the command was called from. */
async function openDocsForView(_shell: AcadusShell, viewId?: unknown): Promise<void> {
  await vscode.env.openExternal(
    vscode.Uri.parse(urlForView(typeof viewId === 'string' ? viewId : undefined)),
  );
}

async function about(shell: AcadusShell): Promise<void> {
  const version = String((shell.context.extension.packageJSON as { version: string }).version);
  const text = aboutText(version);
  const open = 'Open Documentation';
  const repository = 'Open Repository';
  const answer = await vscode.window.showInformationMessage(
    text.message,
    { modal: true, detail: text.detail },
    open,
    repository,
  );
  if (answer === open) await openDocs(shell);
  if (answer === repository) await vscode.env.openExternal(vscode.Uri.parse(ABOUT.repositoryUrl));
}

function showLog(shell: AcadusShell): void {
  shell.log.show(true);
}

async function focusView(viewId: string): Promise<void> {
  await vscode.commands.executeCommand(`${viewId}.focus`);
}

async function getStarted(shell: AcadusShell): Promise<void> {
  await vscode.commands.executeCommand(
    'workbench.action.openWalkthrough',
    `${extensionId(shell)}#acadus.getStarted`,
    false,
  );
}

/** Store the HTTP rewrite backend's API key in the OS keychain (parity item RWR-16). The key never goes into a setting. */
async function setApiKey(shell: AcadusShell): Promise<void> {
  const { prompts, secrets } = shell.platform;
  const key = await prompts.input({
    title: 'AI Rewrite API Key',
    prompt: 'The key is stored in the system keychain. Leave it empty to remove the stored key.',
    password: true,
  });
  if (key === undefined) return;
  await secrets.set(SecretKeys.aiApiKey, key.trim());
  await prompts.notify({
    level: 'info',
    message: key.trim().length > 0 ? 'The API key is stored.' : 'The stored API key is removed.',
  });
}

/**
 * Select the built-in runner for one workspace folder (parity items XC-10, RUN-31). This is the only code
 * that writes the runner setting on its own authority, and only because the user chose it; it writes the
 * folder's value, never the user setting.
 */
async function useBuiltInRunner(shell: AcadusShell, argument?: unknown): Promise<void> {
  const workspace = await targetWorkspace(shell, argument);
  if (!workspace) return;
  await workspace.platform.settings.update('acadus.runner.kind', 'built-in', 'workspace');
  const answer = await shell.platform.prompts.notify({
    level: 'info',
    message: 'The built-in runner is selected for this project',
    detail:
      'It runs Python scripts on this machine. Set acadus.runner.kind to acadus-exp in the Settings editor to switch back.',
    actions: [{ id: 'settings', label: 'Open Acadus Settings' }],
  });
  if (answer === 'settings') await openSettings(shell, '@ext:' + extensionId(shell) + ' runner');
}

async function installToolchain(shell: AcadusShell): Promise<void> {
  const url = latexInstallUrl(shell.platform.environment.platform);
  await vscode.env.openExternal(vscode.Uri.parse(url));
}

/** Rebuild the provenance graph (parity items ACT-03, PRV-38), with a progress display and off the hot path. */
async function reindexProject(shell: AcadusShell, argument?: unknown): Promise<void> {
  const workspace = await targetWorkspace(shell, argument);
  if (!workspace) return;
  const graph = workspace.tryGet(ProvenanceGraphServiceKey);
  if (!graph) {
    await shell.platform.prompts.notify({
      level: 'info',
      message: notAvailableMessage('Acadus: Reindex Provenance Graph'),
    });
    return;
  }
  await shell.platform.prompts.withProgress(
    { title: 'Reindexing the provenance graph', location: 'window', cancellable: false },
    async () => {
      await graph.rebuild();
    },
  );
}

type Handler = (shell: AcadusShell, ...args: unknown[]) => unknown;

/** The handlers the shell itself implements: settings, help, logs, views and the few flows that need no service. */
export const SHELL_HANDLERS: Readonly<Record<string, Handler>> = {
  'acadus.openSettings': openSettings,
  'acadus.openDocs': openDocs,
  'acadus.openDocsForView': openDocsForView,
  'acadus.about': about,
  'acadus.showLog': showLog,
  'acadus.getStarted': getStarted,
  'acadus.setApiKey': setApiKey,
  'acadus.useBuiltInRunner': useBuiltInRunner,
  'acadus.latex.installToolchain': installToolchain,
  'acadus.reindexProject': reindexProject,
  ...Object.fromEntries(
    VIEW_IDS.map((viewId): [string, Handler] => [viewId, () => focusView(viewId)]),
  ),
};
