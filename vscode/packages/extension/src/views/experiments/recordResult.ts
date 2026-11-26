import {
  ExperimentResultError,
  ExperimentResultRecorderKey,
  ExperimentServiceKey,
  offerDiscussResult,
  OUTCOMES,
  type AcadusWorkspace,
} from '@acadus/core';
import type { RecordResultData, RecordResultValues } from '@acadus/webview-ui/forms';

export interface RecordResultDeps {
  readonly workspace: AcadusWorkspace;
  /** The Record Result form of E5 (`formsOf(shell).recordResult`). */
  form(data: RecordResultData): Promise<RecordResultValues | undefined>;
  /** Opens a knowledge base page, for "Discuss this result". */
  openKnowledgeBase?(route: string): void | Promise<void>;
}

/**
 * Record an experiment as one result in the knowledge base (parity items IDX-20 and IDX-22): read the status for
 * the numbers in the form, ask the form, record under a progress display, then tell the person what happened and
 * offer "Discuss this result". Nothing here waits for a notification.
 */
export async function recordExperimentResult(
  deps: RecordResultDeps,
  experimentId: string,
): Promise<void> {
  const { workspace } = deps;
  const prompts = workspace.platform.prompts;
  const status = await workspace.get(ExperimentServiceKey).status(experimentId);
  if (!status.ok) {
    void prompts.notify({ level: 'error', message: `Experiment ${experimentId}: ${status.error}` });
    return;
  }
  const counts = status.value.counts;
  const values = await deps.form({
    experimentId,
    idea: status.value.tests.map((t) => `${t.idea}@${t.version}`).join(', '),
    finished: counts.finished,
    planned: counts.planned,
    outcomes: [...OUTCOMES],
  });
  if (!values) return;
  const { outcome, statement, tests } = values;

  let info;
  try {
    info = await prompts.withProgress(
      { title: `Recording experiment ${experimentId} in the knowledge base`, location: 'window' },
      (operation) =>
        workspace
          .get(ExperimentResultRecorderKey)
          .record(experimentId, outcome, statement, tests, operation),
    );
  } catch (error) {
    if (!(error instanceof ExperimentResultError)) throw error;
    void prompts.notify({
      level: 'error',
      message: `Experiments: ${error.message || 'Recording failed.'}`,
    });
    return;
  }
  if (!info.success || !info.supported) {
    void prompts.notify({
      level: 'error',
      message: `Experiments: ${info.message || 'Recording failed.'}`,
    });
    return;
  }
  if (info.resultId === undefined) {
    void prompts.notify({ level: 'info', message: `Experiments: ${info.message}` });
    return;
  }
  const older = info.experimentIncluded
    ? ''
    : '; this acadus-kb is older and stored it without the experiment block';
  void offerDiscussResult(
    workspace,
    `${info.message}${older}`,
    {
      resultId: info.resultId,
      outcome: outcome.trim().toLowerCase(),
      statement: statement.trim(),
      tests: tests.trim(),
    },
    { openRoute: (route) => deps.openKnowledgeBase?.(route) },
  ).catch((error: unknown) =>
    workspace.platform.log.warn(
      `The offer to discuss a result failed: ${error instanceof Error ? error.message : String(error)}`,
    ),
  );
}
