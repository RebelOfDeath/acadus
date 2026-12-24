import * as vscode from 'vscode';
import {
  AcadusExpInstallerKey,
  AcadusExpKey,
  featureStateText,
  type FeatureStatus,
  MANIFEST_PATH,
  ProjectScaffolderKey,
  SetupServiceKey,
  TexFilesKey,
} from '@acadus/core';
import { targetFolder } from '../commands/targets';
import type { AcadusShell } from '../shell/AcadusShell';
import { featureAction } from './actions';

/**
 * Start one feature. Without an id it asks which, with the state of each. The feature's own command does the
 * rest; this only looks up which one, so the walkthrough and the Command Palette need no list of their own.
 */
async function setup(shell: AcadusShell, id?: unknown): Promise<void> {
  const folder = await targetFolder(shell, undefined, 'Choose the folder');
  if (!folder) return;
  const workspace = await shell.workspaces.ensure(folder);
  workspace.tryGet(TexFilesKey)?.invalidate();
  const { catalogue, features } = await workspace.get(SetupServiceKey).status();
  const { prompts } = shell.platform;
  const chosen: FeatureStatus | undefined =
    features.find((each) => each.feature.id === id) ??
    (await prompts.pick(
      features.map((each) => ({
        value: each,
        label: each.feature.title,
        description: featureStateText(each.state),
        detail: each.feature.summary,
      })),
      { title: catalogue.question, placeholder: catalogue.hint },
    ));
  if (!chosen) return;
  const action = featureAction(chosen.feature, chosen.state);
  if (action) {
    await vscode.commands.executeCommand(action.command);
    return;
  }
  await prompts.notify({
    level: 'info',
    message: `${chosen.feature.title}: this needs ${chosen.state.kind === 'needs' ? chosen.state.need.text : 'nothing'}, and this folder has none yet.`,
  });
}

/**
 * Experiments need acadus-exp and a manifest that names the scripts. This installs the first when it is missing
 * (the installer asks) and writes the second without a manuscript, then shows the Experiments view.
 */
async function setUpExperiments(shell: AcadusShell, argument?: unknown): Promise<void> {
  const folder = await targetFolder(shell, argument, 'Choose the folder');
  if (!folder) return;
  const workspace = await shell.workspaces.ensure(folder);
  const exp = workspace.get(AcadusExpKey);
  if ((await exp.resolve()) === undefined) {
    const report = await workspace.get(AcadusExpInstallerKey).install({
      copyCommand: async (command) => {
        await vscode.env.clipboard.writeText(command);
      },
    });
    if (report.status !== 'installed') return;
  }
  const manifest = workspace.resolve(...MANIFEST_PATH.split('/'));
  if ((await workspace.platform.fs.stat(manifest)) === undefined) {
    await workspace.get(ProjectScaffolderKey).initializeProject({ manuscript: false });
    // The view appears with the manifest; wait for the folder to be tracked.
    for (let i = 0; i < 50 && !shell.workspaces.list().includes(workspace); i++)
      await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await vscode.commands.executeCommand('acadus.experiments');
}

export const setupHandlers = {
  'acadus.setup': setup,
  'acadus.setup.experiments': setUpExperiments,
} as const;
