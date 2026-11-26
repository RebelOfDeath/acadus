// The question before an experiment starts (IDX-08, `ExperimentActions.run` in `ui/ExperimentsPanel.kt`).
import type { Prompts } from '@acadus/core';

export interface ExperimentStartInput {
  experimentId: string;
  /** The plan sentence of the dry run, for example "Plans 8 runs on 2 targets." */
  plan: string;
  /** Warnings of the dry run, shown under the plan. */
  warnings?: readonly string[];
  /** Nothing is left to run and some runs were skipped because they already finished at this commit. */
  everyRunFinished?: boolean;
}

export interface ExperimentStartAnswer {
  /** The user chose to start. */
  start: boolean;
  /** Start with `--rerun`: every run already finished, and the user said to run them all again. */
  rerun: boolean;
}

/** The text of the question: the plan, the warnings, then "Start it?" or the wording for finished runs. */
export function experimentStartMessage(input: ExperimentStartInput): string {
  const parts = [input.plan, ...(input.warnings ?? [])].filter((part) => part.trim() !== '');
  parts.push(
    input.everyRunFinished === true
      ? 'Every run already finished at this commit. Start anyway to run them all again?'
      : 'Start it?',
  );
  return parts.join('\n\n');
}

/**
 * Ask "Run experiment <id>" with the buttons Start and Cancel. When every run already finished at this commit
 * the question says so and a yes starts with `--rerun`. The callers: the Experiments tab (Run), after the target
 * pick and the `--dry-run`.
 */
export async function confirmExperimentStart(
  prompts: Pick<Prompts, 'confirm'>,
  input: ExperimentStartInput,
): Promise<ExperimentStartAnswer> {
  const start = await prompts.confirm({
    title: `Run experiment ${input.experimentId}`,
    message: experimentStartMessage(input),
    confirmLabel: 'Start',
    cancelLabel: 'Cancel',
  });
  return { start, rerun: start && input.everyRunFinished === true };
}
