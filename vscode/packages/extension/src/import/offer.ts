import type { AcadusWorkspace } from '@acadus/core';
import { SETTINGS, type SettingKey } from '@acadus/core';
import { IDEA_FILES, SECRETS_NOTICE } from './plan';
import { runImport } from './runImport';

/** What the offer needs from the shell. `AcadusShell` satisfies it. */
export interface OfferHost {
  readonly commands: { run(id: string, args: readonly unknown[]): Promise<unknown> };
}

/** The settings a PyCharm project file can set: the ones whose Kotlin origin is a project-level class. */
function projectSettingKeys(): SettingKey[] {
  return (Object.keys(SETTINGS) as SettingKey[]).filter((key) => {
    const owner = SETTINGS[key].origin.kotlin.split('.')[0];
    return owner === 'AcadusProjectSettings' || owner === 'AcadusRunnerSettings';
  });
}

/** True when the folder sets none of the project-level Acadus settings yet. */
export function hasNoProjectSettings(workspace: AcadusWorkspace): boolean {
  const { settings } = workspace.platform;
  return projectSettingKeys().every((key) => settings.inspect(key).workspace === undefined);
}

async function hasIdeaFile(workspace: AcadusWorkspace): Promise<boolean> {
  const { fs } = workspace.platform;
  for (const { path } of Object.values(IDEA_FILES)) {
    const stat = await fs.stat(workspace.resolve(path));
    if (stat?.type === 'file') return true;
  }
  return false;
}

/**
 * The one-time offer to import PyCharm settings (decision L2). It shows a notification when the folder has
 * `.idea/acadus.xml` or `.idea/acadus-runner.xml`, the offer was not shown or declined before, and the
 * folder sets no Acadus project setting yet. The returned promise resolves after the notification is
 * answered or dismissed; callers that must not wait start it with `void`.
 *
 * `Review and Import` runs the import for this folder, `Not now` stores nothing (the offer returns at the
 * next start), `Don't ask again` stores `acadus.settingsImportOffered`.
 */
export async function maybeOfferPyCharmImport(
  shell: OfferHost,
  workspace: AcadusWorkspace,
): Promise<void> {
  const { state, prompts } = workspace.platform;
  if (state.get('acadus.settingsImportOffered')) return;
  if (!hasNoProjectSettings(workspace)) return;
  if (!(await hasIdeaFile(workspace))) return;

  const answer = await prompts.notify({
    level: 'info',
    message: `${workspace.name} has Acadus settings from PyCharm. Import them into VS Code?`,
    detail: `The import shows what it would set before it writes anything. ${SECRETS_NOTICE}`,
    actions: [
      { id: 'import', label: 'Review and Import' },
      { id: 'later', label: 'Not now' },
      { id: 'never', label: "Don't Ask Again" },
    ],
  });
  if (answer === 'import') {
    const outcome = await runImport(workspace, prompts, {
      openSettings: () => shell.commands.run('acadus.openSettings', []),
    });
    await outcome.followUp;
  } else if (answer === 'never') {
    await state.update('acadus.settingsImportOffered', true);
  }
}
