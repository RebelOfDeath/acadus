// Change Paper Template, the part before the migration runs (SUP-22): the uncommitted-changes warning and the
// choice of the target template.
import type { Prompts } from '@acadus/core';
import type { TemplateInfo } from '@acadus/webview-ui/src/forms/types';

export interface TemplateChoiceDeps {
  prompts: Pick<Prompts, 'confirm' | 'pick'>;
  /** Every template, in the order of the plugin's enum. */
  templates: readonly TemplateInfo[];
  /** The id of the template the project has now. */
  currentId: string;
  /**
   * The number of uncommitted changes of the project's git repository. `undefined` for a project that is not
   * in a repository or where git could not run, which counts as clean.
   */
  uncommittedChanges: number | undefined;
}

/** The warning text of `MigrateTemplateAction`, with the plugin's dash replaced. */
export function uncommittedMessage(count: number): string {
  return (
    `You have ${count} uncommitted change(s). Template migration lets Claude Code edit a throwaway copy of the ` +
    'manuscript, but applying the result overwrites the real files. Commit your work first so it stays easy to ' +
    'review and revert.'
  );
}

/**
 * Ask which template to migrate to. A repository with uncommitted changes gets the warning first, and
 * cancelling it ends the command. The pick lists every template except the current one, the first in order
 * preselected. `undefined` when the user cancels either step.
 */
export async function chooseMigrationTarget(deps: TemplateChoiceDeps): Promise<string | undefined> {
  const { prompts, templates, currentId, uncommittedChanges } = deps;
  if (uncommittedChanges !== undefined && uncommittedChanges > 0) {
    const proceed = await prompts.confirm({
      title: 'Acadus: Uncommitted Changes',
      message: uncommittedMessage(uncommittedChanges),
      detail: 'Proceed without committing?',
      level: 'danger',
      confirmLabel: 'Proceed Anyway',
      cancelLabel: 'Cancel',
    });
    if (!proceed) return undefined;
  }
  const targets = templates.filter((template) => template.id !== currentId);
  const current = templates.find((template) => template.id === currentId);
  return prompts.pick(
    targets.map((template, index) => ({
      value: template.id,
      label: template.name,
      description: template.files.length > 0 ? `${template.files.length} files` : 'no venue files',
      detail: template.description,
      picked: index === 0,
    })),
    {
      title: `Acadus: Change Paper Template (now ${current?.name ?? currentId})`,
      placeholder:
        'Claude Code reconciles main.tex in a throwaway copy first. Nothing in your project changes until you approve the diff.',
    },
  );
}
