// The Promote dialog of the Experiments tab (IDX-14): which statistic and which format to insert.
import type { Prompts } from '@acadus/core';

export const PROMOTE_STATISTICS = ['mean', 'std', 'min', 'max', 'n'] as const;
export const PROMOTE_DEFAULT_FORMAT = '%.3f';

export interface PromoteChoice {
  stat: string;
  format: string;
}

/** The format that is used: for the statistic `n` the default format is dropped, otherwise the text is trimmed. */
export function promoteFormat(stat: string, text: string): string {
  return stat === 'n' && text === PROMOTE_DEFAULT_FORMAT ? '' : text.trim();
}

/**
 * Ask for the statistic (not for a single run, which uses `mean`) and then for the format. `undefined` when
 * the user dismisses either step.
 */
export async function askPromote(
  prompts: Pick<Prompts, 'pick' | 'input'>,
  options: { label: string; withStat: boolean; hasTexFile: boolean },
): Promise<PromoteChoice | undefined> {
  let stat = 'mean';
  if (options.withStat) {
    const picked = await prompts.pick(
      PROMOTE_STATISTICS.map((value) => ({
        value,
        label: value,
        picked: value === 'mean',
      })),
      {
        title: 'Promote to manuscript (1 of 2): Statistic',
        placeholder: `Number: ${options.label}`,
      },
    );
    if (picked === undefined) return undefined;
    stat = picked;
  }
  const text = await prompts.input({
    title: `Promote to manuscript${options.withStat ? ' (2 of 2)' : ''}: Format`,
    prompt:
      `Number: ${options.label}. A printf format such as %.3f, or empty for the number as it is. ` +
      (options.hasTexFile
        ? 'Inserts \\acadusvalue{...} at the caret of the open .tex file.'
        : 'No .tex file is open: the macro is copied to the clipboard instead.'),
    value: PROMOTE_DEFAULT_FORMAT,
  });
  if (text === undefined) return undefined;
  return { stat, format: promoteFormat(stat, text) };
}
