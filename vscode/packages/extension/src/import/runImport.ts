import type { AcadusWorkspace, Prompts } from '@acadus/core';
import {
  buildImportPlan,
  describePlan,
  IDEA_FILES,
  type IdeaFileId,
  type IdeaFiles,
  type ImportPlan,
  SECRETS_NOTICE,
} from './plan';

export type ImportStatus =
  'no-files' | 'unreadable' | 'nothing-to-import' | 'declined' | 'imported';

export interface ImportOutcome {
  readonly status: ImportStatus;
  readonly plan?: ImportPlan;
  /** Settings and state values written. */
  readonly settingsWritten: number;
  readonly stateWritten: number;
  /** Writes that failed, each as a sentence. */
  readonly failures: readonly string[];
  /** Resolves when the result notification was answered and its action ran. Not awaited by the command. */
  readonly followUp: Promise<void>;
}

export interface ImportHooks {
  /** Open the settings editor filtered to Acadus; called for the `Open Acadus Settings` action. */
  openSettings?: () => unknown;
}

const NO_FOLLOW_UP = Promise.resolve();

function outcome(
  status: ImportStatus,
  parts: Partial<Omit<ImportOutcome, 'status'>> = {},
): ImportOutcome {
  return {
    status,
    settingsWritten: 0,
    stateWritten: 0,
    failures: [],
    followUp: NO_FOLLOW_UP,
    ...parts,
  };
}

/** Read the two project files. A missing file is `null`; any other read error is reported as a problem. */
export async function readIdeaFiles(
  workspace: AcadusWorkspace,
): Promise<{ files: IdeaFiles; errors: string[] }> {
  const files: Partial<Record<IdeaFileId, string | null>> = {};
  const errors: string[] = [];
  for (const [id, { path }] of Object.entries(IDEA_FILES) as [
    IdeaFileId,
    (typeof IDEA_FILES)[IdeaFileId],
  ][]) {
    try {
      files[id] = await workspace.platform.fs.readText(workspace.resolve(path));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      files[id] = null;
      // A folder named like the file reads as EISDIR; treat it as absent.
      if (code !== 'ENOENT' && code !== 'ENOTDIR' && code !== 'EISDIR') {
        errors.push(`${path} could not be read: ${(error as Error).message}`);
      }
    }
  }
  return { files, errors };
}

/** Plan the import for a workspace: reads the files, compares with the current settings and state. */
export async function planImport(
  workspace: AcadusWorkspace,
): Promise<{ plan: ImportPlan; readErrors: string[] }> {
  const { files, errors } = await readIdeaFiles(workspace);
  const { fs, settings, state, env } = workspace.platform;
  const plan = await buildImportPlan(files, {
    root: workspace.root,
    homeDir: env.homeDir,
    settings,
    state,
    pathExists: async (absolute) => (await fs.stat(absolute)) !== undefined,
  });
  return { plan, readErrors: errors };
}

/**
 * The PyCharm settings import (decision L2). Reads `.idea/acadus.xml` and `.idea/acadus-runner.xml`, shows
 * what it would set, and on confirmation writes workspace settings (`.vscode/settings.json`) and workspace
 * state. It never writes under `.idea` and never runs unasked. Secrets are not imported.
 */
export async function runImport(
  workspace: AcadusWorkspace,
  prompts: Prompts = workspace.platform.prompts,
  hooks: ImportHooks = {},
): Promise<ImportOutcome> {
  const { plan, readErrors } = await planImport(workspace);
  const problems = [...readErrors, ...plan.problems];

  if (plan.filesFound.length === 0 && readErrors.length === 0) {
    const followUp = prompts
      .notify({
        level: 'info',
        message: `No PyCharm settings found in ${workspace.name}.`,
        detail: `Neither ${IDEA_FILES.project.path} nor ${IDEA_FILES.runner.path} exists in this folder.`,
      })
      .then(() => undefined);
    return outcome('no-files', { plan, followUp });
  }

  if (plan.settings.length === 0 && plan.state.length === 0) {
    if (problems.length > 0) {
      const followUp = prompts
        .notify({
          level: 'warning',
          message: 'The PyCharm settings could not be imported.',
          detail: problems.join('\n'),
        })
        .then(() => undefined);
      return outcome('unreadable', { plan, followUp });
    }
    await workspace.platform.state.update('acadus.settingsImportOffered', true);
    const followUp = prompts
      .notify({
        level: 'info',
        message: 'Nothing to import from PyCharm.',
        detail:
          'Every value in the PyCharm files already matches VS Code, is a default, or has no counterpart.',
      })
      .then(() => undefined);
    return outcome('nothing-to-import', { plan, followUp });
  }

  const detail = [
    ...describePlan(plan),
    ...(problems.length > 0 ? ['', ...problems] : []),
    '',
    'Nothing under .idea is changed.',
    SECRETS_NOTICE,
  ].join('\n');
  const confirmed = await prompts.confirm({
    title: 'Import Settings from PyCharm',
    message: `Write ${plan.settings.length} setting${plan.settings.length === 1 ? '' : 's'} and ${plan.state.length} remembered value${plan.state.length === 1 ? '' : 's'} for ${workspace.name}?`,
    detail,
    confirmLabel: 'Import',
  });
  if (!confirmed) return outcome('declined', { plan });

  const { settings, state } = workspace.platform;
  const failures: string[] = [];
  let settingsWritten = 0;
  let stateWritten = 0;
  for (const item of plan.settings) {
    try {
      await settings.update(item.key, item.value, 'workspace');
      settingsWritten += 1;
    } catch (error) {
      failures.push(`${item.key}: ${(error as Error).message}`);
    }
  }
  for (const item of plan.state) {
    try {
      await state.update(item.key, item.value as never);
      stateWritten += 1;
    } catch (error) {
      failures.push(`${item.key}: ${(error as Error).message}`);
    }
  }
  await state.update('acadus.settingsImportOffered', true);

  const followUp = prompts
    .notify({
      level: failures.length > 0 ? 'warning' : 'info',
      message: `Imported ${settingsWritten} setting${settingsWritten === 1 ? '' : 's'} and ${stateWritten} remembered value${stateWritten === 1 ? '' : 's'} from PyCharm.`,
      detail:
        failures.length > 0
          ? `${failures.length} could not be written:\n${failures.join('\n')}\n${SECRETS_NOTICE}`
          : SECRETS_NOTICE,
      actions: [{ id: 'settings', label: 'Open Acadus Settings' }],
    })
    .then(async (answer) => {
      if (answer === 'settings') await hooks.openSettings?.();
    });
  return outcome('imported', { plan, settingsWritten, stateWritten, failures, followUp });
}
